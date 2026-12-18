-- Additive Migration (LOCAL TESTING ONLY — do not apply to production without approval):
-- Base Sepolia (84532) Custodial Inbuilt USDC Double-Entry Ledger Infrastructure.
-- Strictly separate from FP (fp_wallets/fp_ledger) and Performance Points (points_wallets/points_ledger).
-- Never stores private keys. Signing worker remains disabled until KMS/HSM custody is provisioned.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1) Internal USDC Accounts (6-decimal integer base units)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.usdc_accounts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  account_type TEXT NOT NULL CHECK (
    account_type IN (
      'user_available',
      'user_reserved',
      'competition_entry_pool',
      'competition_admin_pool',
      'platform_fee_treasury',
      'withdrawal_pending',
      'external_chain_settlement'
    )
  ),
  owner_user_id UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
  competition_id UUID REFERENCES public.competitions(id) ON DELETE RESTRICT,
  balance_base_units BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT usdc_accounts_non_negative_chk CHECK (
    account_type = 'external_chain_settlement' OR balance_base_units >= 0
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS usdc_accounts_user_type_uidx
  ON public.usdc_accounts (account_type, owner_user_id)
  WHERE owner_user_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS usdc_accounts_comp_type_uidx
  ON public.usdc_accounts (account_type, competition_id)
  WHERE competition_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS usdc_accounts_system_type_uidx
  ON public.usdc_accounts (account_type)
  WHERE owner_user_id IS NULL AND competition_id IS NULL;

ALTER TABLE public.usdc_accounts ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "usdc_accounts_owner_select" ON public.usdc_accounts;
CREATE POLICY "usdc_accounts_owner_select" ON public.usdc_accounts
  FOR SELECT USING (auth.uid() = owner_user_id);

DROP POLICY IF EXISTS "usdc_accounts_service_all" ON public.usdc_accounts;
CREATE POLICY "usdc_accounts_service_all" ON public.usdc_accounts
  FOR ALL USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

-- ---------------------------------------------------------------------------
-- 2) Immutable Double-Entry Journal & Ledger Lines
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.usdc_journal_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_type TEXT NOT NULL CHECK (
    entry_type IN (
      'deposit_verified',
      'competition_reserve',
      'competition_pool_transfer',
      'platform_fee',
      'admin_prize_contribution',
      'admin_prize_refund',
      'prize_settlement',
      'competition_refund',
      'withdrawal_reserve',
      'withdrawal_confirmed',
      'withdrawal_released'
    )
  ),
  idempotency_key TEXT NOT NULL UNIQUE,
  competition_id UUID REFERENCES public.competitions(id) ON DELETE RESTRICT,
  tx_hash TEXT CHECK (tx_hash IS NULL OR tx_hash ~ '^0x[a-fA-F0-9]{64}$'),
  chain_id INTEGER NOT NULL DEFAULT 84532 CHECK (chain_id = 84532),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by UUID REFERENCES public.profiles(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Ensure entry_type CHECK constraint stays aligned on idempotent re-application
ALTER TABLE public.usdc_journal_entries
  DROP CONSTRAINT IF EXISTS usdc_journal_entries_entry_type_check;
ALTER TABLE public.usdc_journal_entries
  ADD CONSTRAINT usdc_journal_entries_entry_type_check CHECK (
    entry_type IN (
      'deposit_verified',
      'competition_reserve',
      'competition_pool_transfer',
      'platform_fee',
      'admin_prize_contribution',
      'admin_prize_refund',
      'prize_settlement',
      'competition_refund',
      'withdrawal_reserve',
      'withdrawal_confirmed',
      'withdrawal_released'
    )
  );

CREATE TABLE IF NOT EXISTS public.usdc_ledger_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  journal_entry_id UUID NOT NULL REFERENCES public.usdc_journal_entries(id) ON DELETE RESTRICT,
  account_id UUID NOT NULL REFERENCES public.usdc_accounts(id) ON DELETE RESTRICT,
  direction TEXT NOT NULL CHECK (direction IN ('debit', 'credit')),
  amount_base_units BIGINT NOT NULL CHECK (amount_base_units > 0),
  balance_after_base_units BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS usdc_ledger_lines_account_idx
  ON public.usdc_ledger_lines (account_id, created_at DESC);

ALTER TABLE public.usdc_journal_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usdc_ledger_lines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "usdc_journal_service_all" ON public.usdc_journal_entries;
CREATE POLICY "usdc_journal_service_all" ON public.usdc_journal_entries
  FOR ALL USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "usdc_ledger_lines_owner_select" ON public.usdc_ledger_lines;
CREATE POLICY "usdc_ledger_lines_owner_select" ON public.usdc_ledger_lines
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.usdc_accounts a
      WHERE a.id = usdc_ledger_lines.account_id
        AND a.owner_user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "usdc_ledger_lines_service_all" ON public.usdc_ledger_lines;
CREATE POLICY "usdc_ledger_lines_service_all" ON public.usdc_ledger_lines
  FOR ALL USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

CREATE OR REPLACE FUNCTION public.prevent_usdc_ledger_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'USDC ledger is append-only; use reversing journal entries';
END;
$$;

DROP TRIGGER IF EXISTS trg_usdc_journal_immutable ON public.usdc_journal_entries;
CREATE TRIGGER trg_usdc_journal_immutable
BEFORE UPDATE OR DELETE ON public.usdc_journal_entries
FOR EACH ROW EXECUTE FUNCTION public.prevent_usdc_ledger_mutation();

DROP TRIGGER IF EXISTS trg_usdc_lines_immutable ON public.usdc_ledger_lines;
CREATE TRIGGER trg_usdc_lines_immutable
BEFORE UPDATE OR DELETE ON public.usdc_ledger_lines
FOR EACH ROW EXECUTE FUNCTION public.prevent_usdc_ledger_mutation();

-- ---------------------------------------------------------------------------
-- 3) Verified Base Sepolia Deposits, Block Cursors & Withdrawal Requests
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.usdc_deposit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  chain_id INTEGER NOT NULL DEFAULT 84532 CHECK (chain_id = 84532),
  token_address TEXT NOT NULL CHECK (lower(token_address) = '0x036cbd53842c5426634e7929541ec2318f3dcf7e'),
  tx_hash TEXT NOT NULL CHECK (tx_hash ~ '^0x[a-fA-F0-9]{64}$'),
  log_index INTEGER NOT NULL CHECK (log_index >= 0),
  block_number BIGINT NOT NULL CHECK (block_number > 0),
  from_address TEXT NOT NULL CHECK (from_address ~ '^0x[a-fA-F0-9]{40}$'),
  to_address TEXT NOT NULL CHECK (to_address ~ '^0x[a-fA-F0-9]{40}$'),
  recipient_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  amount_base_units BIGINT NOT NULL CHECK (amount_base_units > 0),
  confirmations INTEGER NOT NULL CHECK (confirmations >= 12),
  journal_entry_id UUID REFERENCES public.usdc_journal_entries(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (chain_id, tx_hash, log_index)
);

CREATE TABLE IF NOT EXISTS public.usdc_chain_cursors (
  chain_id INTEGER NOT NULL CHECK (chain_id = 84532),
  contract_address TEXT NOT NULL CHECK (contract_address ~ '^0x[a-fA-F0-9]{40}$'),
  last_processed_block BIGINT NOT NULL DEFAULT 0 CHECK (last_processed_block >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (chain_id, contract_address)
);

CREATE TABLE IF NOT EXISTS public.usdc_withdrawals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  destination_address TEXT NOT NULL CHECK (destination_address ~ '^0x[a-fA-F0-9]{40}$'),
  amount_base_units BIGINT NOT NULL CHECK (amount_base_units > 0),
  chain_id INTEGER NOT NULL DEFAULT 84532 CHECK (chain_id = 84532),
  status TEXT NOT NULL DEFAULT 'signing_disabled' CHECK (
    status IN ('queued', 'signing_disabled', 'broadcasted', 'confirmed', 'failed', 'cancelled')
  ),
  mfa_verified BOOLEAN NOT NULL DEFAULT false,
  idempotency_key TEXT NOT NULL UNIQUE,
  reserve_journal_entry_id UUID REFERENCES public.usdc_journal_entries(id),
  settlement_journal_entry_id UUID REFERENCES public.usdc_journal_entries(id),
  tx_hash TEXT CHECK (tx_hash IS NULL OR tx_hash ~ '^0x[a-fA-F0-9]{64}$'),
  failure_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.usdc_deposit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usdc_chain_cursors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usdc_withdrawals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "usdc_deposits_owner_select" ON public.usdc_deposit_events;
CREATE POLICY "usdc_deposits_owner_select" ON public.usdc_deposit_events
  FOR SELECT USING (auth.uid() = recipient_user_id);

DROP POLICY IF EXISTS "usdc_deposits_service_all" ON public.usdc_deposit_events;
CREATE POLICY "usdc_deposits_service_all" ON public.usdc_deposit_events
  FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "usdc_cursors_service_all" ON public.usdc_chain_cursors;
CREATE POLICY "usdc_cursors_service_all" ON public.usdc_chain_cursors
  FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "usdc_withdrawals_owner_select" ON public.usdc_withdrawals;
CREATE POLICY "usdc_withdrawals_owner_select" ON public.usdc_withdrawals
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "usdc_withdrawals_service_all" ON public.usdc_withdrawals;
CREATE POLICY "usdc_withdrawals_service_all" ON public.usdc_withdrawals
  FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');

-- ---------------------------------------------------------------------------
-- 4) Helper & Atomic Double-Entry RPCs (SERVICE ROLE ONLY)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ensure_usdc_account(
  p_account_type TEXT,
  p_owner_user_id UUID DEFAULT NULL,
  p_competition_id UUID DEFAULT NULL
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id UUID;
BEGIN
  IF p_owner_user_id IS NOT NULL THEN
    SELECT id INTO v_id FROM public.usdc_accounts
    WHERE account_type = p_account_type AND owner_user_id = p_owner_user_id;
    IF NOT FOUND THEN
      INSERT INTO public.usdc_accounts (account_type, owner_user_id)
      VALUES (p_account_type, p_owner_user_id)
      ON CONFLICT DO NOTHING
      RETURNING id INTO v_id;
      IF v_id IS NULL THEN
        SELECT id INTO v_id FROM public.usdc_accounts
        WHERE account_type = p_account_type AND owner_user_id = p_owner_user_id;
      END IF;
    END IF;
  ELSIF p_competition_id IS NOT NULL THEN
    SELECT id INTO v_id FROM public.usdc_accounts
    WHERE account_type = p_account_type AND competition_id = p_competition_id;
    IF NOT FOUND THEN
      INSERT INTO public.usdc_accounts (account_type, competition_id)
      VALUES (p_account_type, p_competition_id)
      ON CONFLICT DO NOTHING
      RETURNING id INTO v_id;
      IF v_id IS NULL THEN
        SELECT id INTO v_id FROM public.usdc_accounts
        WHERE account_type = p_account_type AND competition_id = p_competition_id;
      END IF;
    END IF;
  ELSE
    SELECT id INTO v_id FROM public.usdc_accounts
    WHERE account_type = p_account_type AND owner_user_id IS NULL AND competition_id IS NULL;
    IF NOT FOUND THEN
      INSERT INTO public.usdc_accounts (account_type)
      VALUES (p_account_type)
      ON CONFLICT DO NOTHING
      RETURNING id INTO v_id;
      IF v_id IS NULL THEN
        SELECT id INTO v_id FROM public.usdc_accounts
        WHERE account_type = p_account_type AND owner_user_id IS NULL AND competition_id IS NULL;
      END IF;
    END IF;
  END IF;
  RETURN v_id;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_usdc_account(TEXT, UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_usdc_account(TEXT, UUID, UUID) TO service_role;

CREATE OR REPLACE FUNCTION public.credit_verified_usdc_deposit(
  p_chain_id INTEGER,
  p_token_address TEXT,
  p_tx_hash TEXT,
  p_log_index INTEGER,
  p_block_number BIGINT,
  p_from_address TEXT,
  p_to_address TEXT,
  p_recipient_user_id UUID,
  p_amount_base_units BIGINT,
  p_confirmations INTEGER
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_existing_journal UUID;
  v_ext_acc UUID;
  v_user_acc UUID;
  v_ext_bal BIGINT;
  v_user_bal BIGINT;
  v_journal_id UUID;
  v_idemp TEXT;
BEGIN
  IF v_caller_role <> 'service_role' AND auth.role() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_chain_id <> 84532 THEN
    RAISE EXCEPTION 'Only Base Sepolia (84532) deposits are permitted' USING ERRCODE = '22023';
  END IF;
  IF lower(p_token_address) <> '0x036cbd53842c5426634e7929541ec2318f3dcf7e' THEN
    RAISE EXCEPTION 'Unsupported token contract address' USING ERRCODE = '22023';
  END IF;
  IF p_amount_base_units IS NULL OR p_amount_base_units <= 0 THEN
    RAISE EXCEPTION 'Deposit amount must be positive' USING ERRCODE = '22023';
  END IF;
  IF p_confirmations < 12 THEN
    RAISE EXCEPTION 'Insufficient confirmations (minimum 12 required)' USING ERRCODE = '22023';
  END IF;

  v_idemp := format('usdc_deposit:%s:%s:%s', p_chain_id, lower(p_tx_hash), p_log_index);
  PERFORM pg_advisory_xact_lock(hashtext(v_idemp));

  SELECT journal_entry_id INTO v_existing_journal
  FROM public.usdc_deposit_events
  WHERE chain_id = p_chain_id AND lower(tx_hash) = lower(p_tx_hash) AND log_index = p_log_index;
  IF FOUND AND v_existing_journal IS NOT NULL THEN
    RETURN v_existing_journal;
  END IF;

  v_ext_acc := public.ensure_usdc_account('external_chain_settlement', NULL, NULL);
  v_user_acc := public.ensure_usdc_account('user_available', p_recipient_user_id, NULL);

  -- Lock accounts in deterministic UUID order
  IF v_ext_acc < v_user_acc THEN
    SELECT balance_base_units INTO v_ext_bal FROM public.usdc_accounts WHERE id = v_ext_acc FOR UPDATE;
    SELECT balance_base_units INTO v_user_bal FROM public.usdc_accounts WHERE id = v_user_acc FOR UPDATE;
  ELSE
    SELECT balance_base_units INTO v_user_bal FROM public.usdc_accounts WHERE id = v_user_acc FOR UPDATE;
    SELECT balance_base_units INTO v_ext_bal FROM public.usdc_accounts WHERE id = v_ext_acc FOR UPDATE;
  END IF;

  v_ext_bal := v_ext_bal - p_amount_base_units;
  v_user_bal := v_user_bal + p_amount_base_units;

  INSERT INTO public.usdc_journal_entries (entry_type, idempotency_key, tx_hash, chain_id, metadata)
  VALUES (
    'deposit_verified',
    v_idemp,
    lower(p_tx_hash),
    p_chain_id,
    jsonb_build_object('logIndex', p_log_index, 'blockNumber', p_block_number, 'from', p_from_address, 'to', p_to_address)
  )
  RETURNING id INTO v_journal_id;

  INSERT INTO public.usdc_ledger_lines (journal_entry_id, account_id, direction, amount_base_units, balance_after_base_units)
  VALUES
    (v_journal_id, v_ext_acc, 'debit', p_amount_base_units, v_ext_bal),
    (v_journal_id, v_user_acc, 'credit', p_amount_base_units, v_user_bal);

  UPDATE public.usdc_accounts SET balance_base_units = v_ext_bal, updated_at = now() WHERE id = v_ext_acc;
  UPDATE public.usdc_accounts SET balance_base_units = v_user_bal, updated_at = now() WHERE id = v_user_acc;

  INSERT INTO public.usdc_deposit_events (
    chain_id, token_address, tx_hash, log_index, block_number,
    from_address, to_address, recipient_user_id, amount_base_units, confirmations, journal_entry_id
  ) VALUES (
    p_chain_id, lower(p_token_address), lower(p_tx_hash), p_log_index, p_block_number,
    p_from_address, p_to_address, p_recipient_user_id, p_amount_base_units, p_confirmations, v_journal_id
  );

  RETURN v_journal_id;
END;
$$;

REVOKE ALL ON FUNCTION public.credit_verified_usdc_deposit(INTEGER, TEXT, TEXT, INTEGER, BIGINT, TEXT, TEXT, UUID, BIGINT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.credit_verified_usdc_deposit(INTEGER, TEXT, TEXT, INTEGER, BIGINT, TEXT, TEXT, UUID, BIGINT, INTEGER) TO service_role;

CREATE OR REPLACE FUNCTION public.request_usdc_withdrawal(
  p_user_id UUID,
  p_destination_address TEXT,
  p_amount_base_units BIGINT,
  p_mfa_verified BOOLEAN,
  p_idempotency_key TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_existing UUID;
  v_avail_acc UUID;
  v_pend_acc UUID;
  v_avail_bal BIGINT;
  v_pend_bal BIGINT;
  v_journal_id UUID;
  v_withdrawal_id UUID;
BEGIN
  IF v_caller_role <> 'service_role' AND auth.role() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_destination_address !~ '^0x[a-fA-F0-9]{40}$' THEN
    RAISE EXCEPTION 'Invalid Base Sepolia destination address' USING ERRCODE = '22023';
  END IF;
  IF p_amount_base_units IS NULL OR p_amount_base_units <= 0 THEN
    RAISE EXCEPTION 'Withdrawal amount must be positive' USING ERRCODE = '22023';
  END IF;
  IF p_mfa_verified IS NOT TRUE THEN
    RAISE EXCEPTION 'MFA verification is required for USDC withdrawals' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('usdc_withdraw:' || p_user_id::text));

  SELECT id INTO v_existing FROM public.usdc_withdrawals WHERE idempotency_key = trim(p_idempotency_key);
  IF FOUND THEN
    RETURN v_existing;
  END IF;

  v_avail_acc := public.ensure_usdc_account('user_available', p_user_id, NULL);
  v_pend_acc := public.ensure_usdc_account('withdrawal_pending', p_user_id, NULL);

  IF v_avail_acc < v_pend_acc THEN
    SELECT balance_base_units INTO v_avail_bal FROM public.usdc_accounts WHERE id = v_avail_acc FOR UPDATE;
    SELECT balance_base_units INTO v_pend_bal FROM public.usdc_accounts WHERE id = v_pend_acc FOR UPDATE;
  ELSE
    SELECT balance_base_units INTO v_pend_bal FROM public.usdc_accounts WHERE id = v_pend_acc FOR UPDATE;
    SELECT balance_base_units INTO v_avail_bal FROM public.usdc_accounts WHERE id = v_avail_acc FOR UPDATE;
  END IF;

  IF v_avail_bal < p_amount_base_units THEN
    RAISE EXCEPTION 'Insufficient available USDC balance (% < %)', v_avail_bal, p_amount_base_units
      USING ERRCODE = '22023';
  END IF;

  v_avail_bal := v_avail_bal - p_amount_base_units;
  v_pend_bal := v_pend_bal + p_amount_base_units;

  INSERT INTO public.usdc_journal_entries (entry_type, idempotency_key, chain_id, metadata, created_by)
  VALUES (
    'withdrawal_reserve',
    'withdraw_reserve:' || trim(p_idempotency_key),
    84532,
    jsonb_build_object('destination', p_destination_address, 'amount', p_amount_base_units),
    p_user_id
  )
  RETURNING id INTO v_journal_id;

  INSERT INTO public.usdc_ledger_lines (journal_entry_id, account_id, direction, amount_base_units, balance_after_base_units)
  VALUES
    (v_journal_id, v_avail_acc, 'debit', p_amount_base_units, v_avail_bal),
    (v_journal_id, v_pend_acc, 'credit', p_amount_base_units, v_pend_bal);

  UPDATE public.usdc_accounts SET balance_base_units = v_avail_bal, updated_at = now() WHERE id = v_avail_acc;
  UPDATE public.usdc_accounts SET balance_base_units = v_pend_bal, updated_at = now() WHERE id = v_pend_acc;

  INSERT INTO public.usdc_withdrawals (
    user_id, destination_address, amount_base_units, chain_id, status, mfa_verified, idempotency_key, reserve_journal_entry_id
  ) VALUES (
    p_user_id, p_destination_address, p_amount_base_units, 84532, 'signing_disabled', true, trim(p_idempotency_key), v_journal_id
  )
  RETURNING id INTO v_withdrawal_id;

  RETURN v_withdrawal_id;
END;
$$;

REVOKE ALL ON FUNCTION public.request_usdc_withdrawal(UUID, TEXT, BIGINT, BOOLEAN, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.request_usdc_withdrawal(UUID, TEXT, BIGINT, BOOLEAN, TEXT) TO service_role;

-- ---------------------------------------------------------------------------
-- 5) User Deposit Addresses (public address only — NEVER stores private keys)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.usdc_deposit_addresses (
  user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE RESTRICT,
  chain_id INTEGER NOT NULL DEFAULT 84532 CHECK (chain_id = 84532),
  deposit_address TEXT NOT NULL UNIQUE CHECK (deposit_address ~ '^0x[a-fA-F0-9]{40}$'),
  key_provider TEXT NOT NULL DEFAULT 'kms_pending',
  derivation_ref TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS usdc_deposit_addresses_addr_lower_uidx
  ON public.usdc_deposit_addresses (lower(deposit_address));

CREATE SEQUENCE IF NOT EXISTS public.usdc_deposit_derivation_seq
  AS INTEGER
  START WITH 0
  MINVALUE 0
  INCREMENT BY 1;

CREATE OR REPLACE FUNCTION public.next_usdc_deposit_derivation_index()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
BEGIN
  IF v_caller_role <> 'service_role' AND auth.role() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  RETURN nextval('public.usdc_deposit_derivation_seq')::integer;
END;
$$;

REVOKE ALL ON FUNCTION public.next_usdc_deposit_derivation_index() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.next_usdc_deposit_derivation_index() TO service_role;

CREATE OR REPLACE FUNCTION public.assign_user_deposit_address(
  p_user_id UUID,
  p_deposit_address TEXT,
  p_key_provider TEXT DEFAULT 'hd_xpub_ledger',
  p_derivation_ref TEXT DEFAULT NULL
)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_existing TEXT;
  v_addr TEXT := trim(p_deposit_address);
BEGIN
  IF v_caller_role <> 'service_role' AND auth.role() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF v_addr !~ '^0x[a-fA-F0-9]{40}$' THEN
    RAISE EXCEPTION 'Invalid Base Sepolia deposit address' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('usdc_deposit_addr:' || p_user_id::text));

  SELECT deposit_address INTO v_existing
  FROM public.usdc_deposit_addresses
  WHERE user_id = p_user_id;

  IF FOUND AND v_existing IS NOT NULL THEN
    RETURN v_existing;
  END IF;

  INSERT INTO public.usdc_deposit_addresses (user_id, chain_id, deposit_address, key_provider, derivation_ref)
  VALUES (p_user_id, 84532, v_addr, coalesce(nullif(trim(p_key_provider), ''), 'hd_xpub_ledger'), p_derivation_ref);

  -- Synchronize 1:1 wallet_accounts record (Base Sepolia 84532)
  INSERT INTO public.wallet_accounts (user_id, provider, provider_wallet_id, address, chain_id, status, last_error)
  VALUES (p_user_id, coalesce(nullif(trim(p_key_provider), ''), 'hd_xpub_ledger'), p_derivation_ref, v_addr, 84532, 'ready', NULL)
  ON CONFLICT (user_id) DO UPDATE
  SET provider = EXCLUDED.provider,
      provider_wallet_id = COALESCE(wallet_accounts.provider_wallet_id, EXCLUDED.provider_wallet_id),
      address = COALESCE(wallet_accounts.address, EXCLUDED.address),
      chain_id = 84532,
      status = 'ready',
      last_error = NULL,
      updated_at = now();

  -- Pre-initialize user ledger accounts cleanly
  PERFORM public.ensure_usdc_account('user_available', p_user_id, NULL);
  PERFORM public.ensure_usdc_account('user_reserved', p_user_id, NULL);

  RETURN v_addr;
END;
$$;

REVOKE ALL ON FUNCTION public.assign_user_deposit_address(UUID, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assign_user_deposit_address(UUID, TEXT, TEXT, TEXT) TO service_role;

ALTER TABLE public.usdc_deposit_addresses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "usdc_deposit_addresses_owner_select" ON public.usdc_deposit_addresses;
CREATE POLICY "usdc_deposit_addresses_owner_select" ON public.usdc_deposit_addresses
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "usdc_deposit_addresses_service_all" ON public.usdc_deposit_addresses;
CREATE POLICY "usdc_deposit_addresses_service_all" ON public.usdc_deposit_addresses
  FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');

-- ---------------------------------------------------------------------------
-- 6) Release / Confirm Withdrawal + Reserve Competition Entry + Reconciliation
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.release_usdc_withdrawal_reservation(
  p_withdrawal_id UUID,
  p_failure_reason TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_w public.usdc_withdrawals%ROWTYPE;
  v_avail_acc UUID;
  v_pend_acc UUID;
  v_avail_bal BIGINT;
  v_pend_bal BIGINT;
  v_journal_id UUID;
BEGIN
  IF v_caller_role <> 'service_role' AND auth.role() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_w FROM public.usdc_withdrawals WHERE id = p_withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Withdrawal not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_w.status IN ('confirmed', 'failed', 'cancelled') THEN
    RETURN v_w.settlement_journal_entry_id;
  END IF;

  v_avail_acc := public.ensure_usdc_account('user_available', v_w.user_id, NULL);
  v_pend_acc := public.ensure_usdc_account('withdrawal_pending', v_w.user_id, NULL);

  IF v_avail_acc < v_pend_acc THEN
    SELECT balance_base_units INTO v_avail_bal FROM public.usdc_accounts WHERE id = v_avail_acc FOR UPDATE;
    SELECT balance_base_units INTO v_pend_bal FROM public.usdc_accounts WHERE id = v_pend_acc FOR UPDATE;
  ELSE
    SELECT balance_base_units INTO v_pend_bal FROM public.usdc_accounts WHERE id = v_pend_acc FOR UPDATE;
    SELECT balance_base_units INTO v_avail_bal FROM public.usdc_accounts WHERE id = v_avail_acc FOR UPDATE;
  END IF;

  IF v_pend_bal < v_w.amount_base_units THEN
    RAISE EXCEPTION 'Pending withdrawal balance inconsistency' USING ERRCODE = '22023';
  END IF;

  v_pend_bal := v_pend_bal - v_w.amount_base_units;
  v_avail_bal := v_avail_bal + v_w.amount_base_units;

  INSERT INTO public.usdc_journal_entries (entry_type, idempotency_key, chain_id, metadata)
  VALUES (
    'withdrawal_released',
    'withdraw_release:' || v_w.id::text,
    84532,
    jsonb_build_object('withdrawalId', v_w.id, 'reason', coalesce(p_failure_reason, 'Withdrawal failed'))
  )
  RETURNING id INTO v_journal_id;

  INSERT INTO public.usdc_ledger_lines (journal_entry_id, account_id, direction, amount_base_units, balance_after_base_units)
  VALUES
    (v_journal_id, v_pend_acc, 'debit', v_w.amount_base_units, v_pend_bal),
    (v_journal_id, v_avail_acc, 'credit', v_w.amount_base_units, v_avail_bal);

  UPDATE public.usdc_accounts SET balance_base_units = v_pend_bal, updated_at = now() WHERE id = v_pend_acc;
  UPDATE public.usdc_accounts SET balance_base_units = v_avail_bal, updated_at = now() WHERE id = v_avail_acc;

  UPDATE public.usdc_withdrawals
  SET status = 'failed',
      failure_reason = coalesce(nullif(trim(p_failure_reason), ''), 'Withdrawal failed'),
      settlement_journal_entry_id = v_journal_id,
      updated_at = now()
  WHERE id = v_w.id;

  RETURN v_journal_id;
END;
$$;

REVOKE ALL ON FUNCTION public.release_usdc_withdrawal_reservation(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.release_usdc_withdrawal_reservation(UUID, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.confirm_usdc_withdrawal(
  p_withdrawal_id UUID,
  p_tx_hash TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_w public.usdc_withdrawals%ROWTYPE;
  v_pend_acc UUID;
  v_ext_acc UUID;
  v_pend_bal BIGINT;
  v_ext_bal BIGINT;
  v_journal_id UUID;
BEGIN
  IF v_caller_role <> 'service_role' AND auth.role() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_tx_hash IS NULL OR p_tx_hash !~ '^0x[a-fA-F0-9]{64}$' THEN
    RAISE EXCEPTION 'Valid 32-byte confirmed tx_hash is required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_w FROM public.usdc_withdrawals WHERE id = p_withdrawal_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Withdrawal not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_w.status = 'confirmed' THEN
    RETURN v_w.settlement_journal_entry_id;
  END IF;
  IF v_w.status IN ('failed', 'cancelled') THEN
    RAISE EXCEPTION 'Cannot confirm a failed or cancelled withdrawal' USING ERRCODE = '22023';
  END IF;

  v_pend_acc := public.ensure_usdc_account('withdrawal_pending', v_w.user_id, NULL);
  v_ext_acc := public.ensure_usdc_account('external_chain_settlement', NULL, NULL);

  IF v_pend_acc < v_ext_acc THEN
    SELECT balance_base_units INTO v_pend_bal FROM public.usdc_accounts WHERE id = v_pend_acc FOR UPDATE;
    SELECT balance_base_units INTO v_ext_bal FROM public.usdc_accounts WHERE id = v_ext_acc FOR UPDATE;
  ELSE
    SELECT balance_base_units INTO v_ext_bal FROM public.usdc_accounts WHERE id = v_ext_acc FOR UPDATE;
    SELECT balance_base_units INTO v_pend_bal FROM public.usdc_accounts WHERE id = v_pend_acc FOR UPDATE;
  END IF;

  IF v_pend_bal < v_w.amount_base_units THEN
    RAISE EXCEPTION 'Pending withdrawal balance inconsistency' USING ERRCODE = '22023';
  END IF;

  v_pend_bal := v_pend_bal - v_w.amount_base_units;
  v_ext_bal := v_ext_bal + v_w.amount_base_units;

  INSERT INTO public.usdc_journal_entries (entry_type, idempotency_key, tx_hash, chain_id, metadata)
  VALUES (
    'withdrawal_confirmed',
    'withdraw_confirm:' || v_w.id::text,
    lower(p_tx_hash),
    84532,
    jsonb_build_object('withdrawalId', v_w.id, 'destination', v_w.destination_address)
  )
  RETURNING id INTO v_journal_id;

  INSERT INTO public.usdc_ledger_lines (journal_entry_id, account_id, direction, amount_base_units, balance_after_base_units)
  VALUES
    (v_journal_id, v_pend_acc, 'debit', v_w.amount_base_units, v_pend_bal),
    (v_journal_id, v_ext_acc, 'credit', v_w.amount_base_units, v_ext_bal);

  UPDATE public.usdc_accounts SET balance_base_units = v_pend_bal, updated_at = now() WHERE id = v_pend_acc;
  UPDATE public.usdc_accounts SET balance_base_units = v_ext_bal, updated_at = now() WHERE id = v_ext_acc;

  UPDATE public.usdc_withdrawals
  SET status = 'confirmed',
      tx_hash = lower(p_tx_hash),
      settlement_journal_entry_id = v_journal_id,
      updated_at = now()
  WHERE id = v_w.id;

  RETURN v_journal_id;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_usdc_withdrawal(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_usdc_withdrawal(UUID, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.reconcile_usdc_treasury(p_onchain_treasury_base_units BIGINT)
RETURNS TABLE (
  total_user_available BIGINT,
  total_user_reserved BIGINT,
  total_competition_pools BIGINT,
  total_withdrawal_pending BIGINT,
  total_liabilities BIGINT,
  onchain_treasury BIGINT,
  delta_base_units BIGINT,
  is_solvent BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_avail BIGINT := 0;
  v_res BIGINT := 0;
  v_pools BIGINT := 0;
  v_pend BIGINT := 0;
  v_liab BIGINT := 0;
BEGIN
  IF v_caller_role <> 'service_role' AND auth.role() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(sum(balance_base_units), 0) INTO v_avail FROM public.usdc_accounts WHERE account_type = 'user_available';
  SELECT coalesce(sum(balance_base_units), 0) INTO v_res FROM public.usdc_accounts WHERE account_type = 'user_reserved';
  SELECT coalesce(sum(balance_base_units), 0) INTO v_pools FROM public.usdc_accounts WHERE account_type IN ('competition_entry_pool', 'competition_admin_pool');
  SELECT coalesce(sum(balance_base_units), 0) INTO v_pend FROM public.usdc_accounts WHERE account_type = 'withdrawal_pending';

  v_liab := v_avail + v_res + v_pools + v_pend;

  RETURN QUERY SELECT
    v_avail,
    v_res,
    v_pools,
    v_pend,
    v_liab,
    p_onchain_treasury_base_units,
    p_onchain_treasury_base_units - v_liab,
    (p_onchain_treasury_base_units >= v_liab);
END;
$$;

REVOKE ALL ON FUNCTION public.reconcile_usdc_treasury(BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reconcile_usdc_treasury(BIGINT) TO service_role;

CREATE OR REPLACE FUNCTION public.get_my_usdc_wallet()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_avail BIGINT := 0;
  v_res BIGINT := 0;
  v_pend BIGINT := 0;
  v_deposit_addr TEXT := NULL;
  v_withdrawals JSONB;
  v_transactions JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT coalesce(balance_base_units, 0) INTO v_avail
  FROM public.usdc_accounts WHERE account_type = 'user_available' AND owner_user_id = v_uid;

  SELECT coalesce(balance_base_units, 0) INTO v_res
  FROM public.usdc_accounts WHERE account_type = 'user_reserved' AND owner_user_id = v_uid;

  SELECT coalesce(balance_base_units, 0) INTO v_pend
  FROM public.usdc_accounts WHERE account_type = 'withdrawal_pending' AND owner_user_id = v_uid;

  SELECT deposit_address INTO v_deposit_addr
  FROM public.usdc_deposit_addresses WHERE user_id = v_uid;

  IF v_deposit_addr IS NULL THEN
    SELECT address INTO v_deposit_addr
    FROM public.wallet_accounts WHERE user_id = v_uid AND status = 'ready' AND address IS NOT NULL;
  END IF;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', w.id,
        'destinationAddress', w.destination_address,
        'amountBaseUnits', w.amount_base_units::text,
        'status', w.status,
        'txHash', w.tx_hash,
        'failureReason', w.failure_reason,
        'createdAt', w.created_at
      ) ORDER BY w.created_at DESC
    ),
    '[]'::jsonb
  ) INTO v_withdrawals
  FROM (
    SELECT * FROM public.usdc_withdrawals WHERE user_id = v_uid ORDER BY created_at DESC LIMIT 25
  ) w;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', t.id,
        'entryType', t.entry_type,
        'accountType', t.account_type,
        'direction', t.direction,
        'amountBaseUnits', t.amount_base_units::text,
        'balanceAfterBaseUnits', t.balance_after_base_units::text,
        'competitionId', t.competition_id,
        'txHash', t.tx_hash,
        'createdAt', t.created_at
      ) ORDER BY t.created_at DESC
    ),
    '[]'::jsonb
  ) INTO v_transactions
  FROM (
    SELECT
      l.id,
      j.entry_type,
      a.account_type,
      l.direction,
      l.amount_base_units,
      l.balance_after_base_units,
      j.competition_id,
      j.tx_hash,
      l.created_at
    FROM public.usdc_ledger_lines l
    JOIN public.usdc_accounts a ON a.id = l.account_id
    JOIN public.usdc_journal_entries j ON j.id = l.journal_entry_id
    WHERE a.owner_user_id = v_uid
      AND (
        a.account_type = 'user_available'
        OR (a.account_type = 'user_reserved' AND j.entry_type = 'competition_pool_transfer')
        OR (a.account_type = 'withdrawal_pending' AND j.entry_type = 'withdrawal_confirmed')
      )
    ORDER BY l.created_at DESC
    LIMIT 50
  ) t;

  RETURN jsonb_build_object(
    'userId', v_uid,
    'chainId', 84532,
    'availableBaseUnits', coalesce(v_avail, 0)::text,
    'reservedBaseUnits', coalesce(v_res, 0)::text,
    'withdrawalPendingBaseUnits', coalesce(v_pend, 0)::text,
    'depositAddress', v_deposit_addr,
    'withdrawals', v_withdrawals,
    'transactions', v_transactions
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_usdc_wallet() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_usdc_wallet() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7) Escrow Transactions, Settlement Records & Prize Claims (Reconciliation)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.escrow_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  competition_id UUID REFERENCES public.competitions(id) ON DELETE RESTRICT,
  user_id UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
  tx_type TEXT NOT NULL CHECK (
    tx_type IN ('create_competition', 'admin_fund', 'entry', 'settle', 'prize_claim', 'fee_claim', 'refund')
  ),
  chain_id INTEGER NOT NULL DEFAULT 84532 CHECK (chain_id = 84532),
  contract_address TEXT NOT NULL CHECK (contract_address ~ '^0x[a-fA-F0-9]{40}$'),
  tx_hash TEXT UNIQUE CHECK (tx_hash IS NULL OR tx_hash ~ '^0x[a-fA-F0-9]{64}$'),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'confirmed', 'reverted', 'dropped', 'replaced')
  ),
  block_number BIGINT CHECK (block_number IS NULL OR block_number > 0),
  confirmations INTEGER NOT NULL DEFAULT 0 CHECK (confirmations >= 0),
  idempotency_key TEXT NOT NULL UNIQUE,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  confirmed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.competition_settlements (
  competition_id UUID PRIMARY KEY REFERENCES public.competitions(id) ON DELETE RESTRICT,
  escrow_competition_id BIGINT NOT NULL CHECK (escrow_competition_id > 0),
  result_hash TEXT NOT NULL CHECK (result_hash ~ '^0x[a-fA-F0-9]{64}$'),
  scoring_version TEXT NOT NULL,
  winner_count INTEGER NOT NULL CHECK (winner_count > 0),
  cutoff_tie_count INTEGER NOT NULL DEFAULT 0 CHECK (cutoff_tie_count >= 0),
  total_distributed_base_units BIGINT NOT NULL CHECK (total_distributed_base_units >= 0),
  platform_fee_base_units BIGINT NOT NULL DEFAULT 0 CHECK (platform_fee_base_units >= 0),
  status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'submitted', 'confirmed', 'failed')),
  settlement_tx_hash TEXT UNIQUE CHECK (settlement_tx_hash IS NULL OR settlement_tx_hash ~ '^0x[a-fA-F0-9]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  confirmed_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.competition_prize_claims (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  competition_id UUID NOT NULL REFERENCES public.competitions(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  winner_address TEXT NOT NULL CHECK (winner_address ~ '^0x[a-fA-F0-9]{40}$'),
  amount_base_units BIGINT NOT NULL CHECK (amount_base_units > 0),
  status TEXT NOT NULL DEFAULT 'claimable' CHECK (status IN ('claimable', 'claimed')),
  claim_tx_hash TEXT UNIQUE CHECK (claim_tx_hash IS NULL OR claim_tx_hash ~ '^0x[a-fA-F0-9]{64}$'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  claimed_at TIMESTAMPTZ,
  UNIQUE (competition_id, user_id)
);

ALTER TABLE public.escrow_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.competition_settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.competition_prize_claims ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "escrow_tx_service_all" ON public.escrow_transactions;
CREATE POLICY "escrow_tx_service_all" ON public.escrow_transactions
  FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "comp_settlements_read_all" ON public.competition_settlements;
CREATE POLICY "comp_settlements_read_all" ON public.competition_settlements
  FOR SELECT USING (true);

DROP POLICY IF EXISTS "comp_settlements_service_all" ON public.competition_settlements;
CREATE POLICY "comp_settlements_service_all" ON public.competition_settlements
  FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');

DROP POLICY IF EXISTS "prize_claims_owner_select" ON public.competition_prize_claims;
CREATE POLICY "prize_claims_owner_select" ON public.competition_prize_claims
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "prize_claims_service_all" ON public.competition_prize_claims;
CREATE POLICY "prize_claims_service_all" ON public.competition_prize_claims
  FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');

-- ---------------------------------------------------------------------------
-- 8) In-App Wallet <-> CompetitionEscrow Atomic Accounting RPCs (SERVICE ROLE ONLY)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reserve_usdc_competition_entry(
  p_user_id UUID,
  p_competition_id UUID,
  p_stake_base_units BIGINT,
  p_min_stake_base_units BIGINT,
  p_max_stake_base_units BIGINT,
  p_idempotency_key TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_existing UUID;
  v_avail_acc UUID;
  v_res_acc UUID;
  v_avail_bal BIGINT;
  v_res_bal BIGINT;
  v_journal_id UUID;
BEGIN
  IF v_caller_role <> 'service_role' AND auth.role() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_stake_base_units IS NULL OR p_stake_base_units <= 0 THEN
    RAISE EXCEPTION 'Competition entry stake must be positive' USING ERRCODE = '22023';
  END IF;
  IF p_min_stake_base_units IS NULL OR p_max_stake_base_units IS NULL
     OR p_min_stake_base_units <= 0 OR p_max_stake_base_units < p_min_stake_base_units THEN
    RAISE EXCEPTION 'Invalid competition stake bounds' USING ERRCODE = '22023';
  END IF;
  IF p_stake_base_units < p_min_stake_base_units OR p_stake_base_units > p_max_stake_base_units THEN
    RAISE EXCEPTION 'Stake % is outside allowed range [%..%]',
      p_stake_base_units, p_min_stake_base_units, p_max_stake_base_units
      USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('usdc_comp_entry:' || p_user_id::text || ':' || p_competition_id::text));

  SELECT id INTO v_existing FROM public.usdc_journal_entries WHERE idempotency_key = trim(p_idempotency_key);
  IF FOUND THEN
    RETURN v_existing;
  END IF;

  v_avail_acc := public.ensure_usdc_account('user_available', p_user_id, NULL);
  v_res_acc := public.ensure_usdc_account('user_reserved', p_user_id, NULL);

  IF v_avail_acc < v_res_acc THEN
    SELECT balance_base_units INTO v_avail_bal FROM public.usdc_accounts WHERE id = v_avail_acc FOR UPDATE;
    SELECT balance_base_units INTO v_res_bal FROM public.usdc_accounts WHERE id = v_res_acc FOR UPDATE;
  ELSE
    SELECT balance_base_units INTO v_res_bal FROM public.usdc_accounts WHERE id = v_res_acc FOR UPDATE;
    SELECT balance_base_units INTO v_avail_bal FROM public.usdc_accounts WHERE id = v_avail_acc FOR UPDATE;
  END IF;

  IF v_avail_bal < p_stake_base_units THEN
    RAISE EXCEPTION 'Insufficient available USDC balance (% < %)', v_avail_bal, p_stake_base_units
      USING ERRCODE = '22023';
  END IF;

  v_avail_bal := v_avail_bal - p_stake_base_units;
  v_res_bal := v_res_bal + p_stake_base_units;

  INSERT INTO public.usdc_journal_entries (entry_type, idempotency_key, competition_id, chain_id, metadata, created_by)
  VALUES (
    'competition_reserve',
    trim(p_idempotency_key),
    p_competition_id,
    84532,
    jsonb_build_object(
      'stakeBaseUnits', p_stake_base_units,
      'minStakeBaseUnits', p_min_stake_base_units,
      'maxStakeBaseUnits', p_max_stake_base_units
    ),
    p_user_id
  )
  RETURNING id INTO v_journal_id;

  INSERT INTO public.usdc_ledger_lines (journal_entry_id, account_id, direction, amount_base_units, balance_after_base_units)
  VALUES
    (v_journal_id, v_avail_acc, 'debit', p_stake_base_units, v_avail_bal),
    (v_journal_id, v_res_acc, 'credit', p_stake_base_units, v_res_bal);

  UPDATE public.usdc_accounts SET balance_base_units = v_avail_bal, updated_at = now() WHERE id = v_avail_acc;
  UPDATE public.usdc_accounts SET balance_base_units = v_res_bal, updated_at = now() WHERE id = v_res_acc;

  RETURN v_journal_id;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_usdc_competition_entry(UUID, UUID, BIGINT, BIGINT, BIGINT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_usdc_competition_entry(UUID, UUID, BIGINT, BIGINT, BIGINT, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.confirm_usdc_competition_entry_to_escrow(
  p_user_id UUID,
  p_competition_id UUID,
  p_stake_base_units BIGINT,
  p_escrow_contract_address TEXT,
  p_tx_hash TEXT,
  p_idempotency_key TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_existing UUID;
  v_res_acc UUID;
  v_pool_acc UUID;
  v_fee_acc UUID;
  v_res_bal BIGINT;
  v_pool_bal BIGINT;
  v_fee_bal BIGINT;
  v_prev_gross BIGINT := 0;
  v_prev_fee BIGINT := 0;
  v_new_total_fee BIGINT := 0;
  v_fee BIGINT;
  v_net BIGINT;
  v_journal_id UUID;
BEGIN
  IF v_caller_role <> 'service_role' AND auth.role() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_stake_base_units IS NULL OR p_stake_base_units <= 0 THEN
    RAISE EXCEPTION 'Stake must be positive' USING ERRCODE = '22023';
  END IF;
  IF p_tx_hash IS NULL OR p_tx_hash !~ '^0x[a-fA-F0-9]{64}$' THEN
    RAISE EXCEPTION 'Confirmed Base Sepolia escrow tx_hash is required' USING ERRCODE = '22023';
  END IF;
  IF p_escrow_contract_address IS NULL OR p_escrow_contract_address !~ '^0x[a-fA-F0-9]{40}$' THEN
    RAISE EXCEPTION 'Valid CompetitionEscrow contract address is required' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('usdc_comp_pool:' || p_competition_id::text));
  PERFORM pg_advisory_xact_lock(hashtext('usdc_comp_confirm:' || p_user_id::text || ':' || p_competition_id::text));

  SELECT id INTO v_existing FROM public.usdc_journal_entries WHERE idempotency_key = trim(p_idempotency_key);
  IF FOUND THEN
    RETURN v_existing;
  END IF;

  -- Mandatory 5% (500 bps) platform fee on combined gross funding (participant entries + admin contributions),
  -- computed cumulatively so integer division matches CompetitionEscrow.sol with zero micro-USDC drift.
  SELECT
    coalesce(sum(
      CASE
        WHEN entry_type = 'competition_pool_transfer' THEN coalesce((metadata->>'stakeBaseUnits')::bigint, 0)
        WHEN entry_type = 'admin_prize_contribution' THEN coalesce((metadata->>'adminGrossBaseUnits')::bigint, 0)
        WHEN entry_type = 'competition_refund' AND metadata->>'refundType' = 'cancelled_competition_100pct'
          THEN -coalesce((metadata->>'stakeBaseUnits')::bigint, 0)
        WHEN entry_type = 'admin_prize_refund'
          THEN -coalesce((metadata->>'adminGrossBaseUnits')::bigint, 0)
        ELSE 0
      END
    ), 0),
    coalesce(sum(
      CASE
        WHEN entry_type IN ('competition_pool_transfer', 'admin_prize_contribution')
          THEN coalesce((metadata->>'platformFeeBaseUnits')::bigint, 0)
        WHEN entry_type IN ('competition_refund', 'admin_prize_refund')
          THEN -coalesce((metadata->>'feeReversedBaseUnits')::bigint, 0)
        ELSE 0
      END
    ), 0)
  INTO v_prev_gross, v_prev_fee
  FROM public.usdc_journal_entries
  WHERE competition_id = p_competition_id;

  v_prev_gross := GREATEST(0, v_prev_gross);
  v_prev_fee := GREATEST(0, v_prev_fee);
  v_new_total_fee := ((v_prev_gross + p_stake_base_units) * 500) / 10000;
  v_fee := GREATEST(0, v_new_total_fee - v_prev_fee);
  v_net := p_stake_base_units - v_fee;

  v_res_acc := public.ensure_usdc_account('user_reserved', p_user_id, NULL);
  v_pool_acc := public.ensure_usdc_account('competition_entry_pool', NULL, p_competition_id);
  v_fee_acc := public.ensure_usdc_account('platform_fee_treasury', NULL, NULL);

  PERFORM 1 FROM public.usdc_accounts WHERE id IN (v_res_acc, v_pool_acc, v_fee_acc) ORDER BY id FOR UPDATE;

  SELECT balance_base_units INTO v_res_bal FROM public.usdc_accounts WHERE id = v_res_acc;
  SELECT balance_base_units INTO v_pool_bal FROM public.usdc_accounts WHERE id = v_pool_acc;
  SELECT balance_base_units INTO v_fee_bal FROM public.usdc_accounts WHERE id = v_fee_acc;

  IF v_res_bal < p_stake_base_units THEN
    RAISE EXCEPTION 'Insufficient reserved USDC balance (% < %)', v_res_bal, p_stake_base_units
      USING ERRCODE = '22023';
  END IF;

  v_res_bal := v_res_bal - p_stake_base_units;
  v_pool_bal := v_pool_bal + v_net;
  v_fee_bal := v_fee_bal + v_fee;

  INSERT INTO public.usdc_journal_entries (entry_type, idempotency_key, competition_id, tx_hash, chain_id, metadata, created_by)
  VALUES (
    'competition_pool_transfer',
    trim(p_idempotency_key),
    p_competition_id,
    lower(p_tx_hash),
    84532,
    jsonb_build_object(
      'stakeBaseUnits', p_stake_base_units,
      'netPoolBaseUnits', v_net,
      'platformFeeBaseUnits', v_fee,
      'escrowContract', lower(p_escrow_contract_address)
    ),
    p_user_id
  )
  RETURNING id INTO v_journal_id;

  INSERT INTO public.usdc_ledger_lines (journal_entry_id, account_id, direction, amount_base_units, balance_after_base_units)
  VALUES
    (v_journal_id, v_res_acc, 'debit', p_stake_base_units, v_res_bal),
    (v_journal_id, v_pool_acc, 'credit', v_net, v_pool_bal);

  IF v_fee > 0 THEN
    INSERT INTO public.usdc_ledger_lines (journal_entry_id, account_id, direction, amount_base_units, balance_after_base_units)
    VALUES (v_journal_id, v_fee_acc, 'credit', v_fee, v_fee_bal);
  END IF;

  UPDATE public.usdc_accounts SET balance_base_units = v_res_bal, updated_at = now() WHERE id = v_res_acc;
  UPDATE public.usdc_accounts SET balance_base_units = v_pool_bal, updated_at = now() WHERE id = v_pool_acc;
  UPDATE public.usdc_accounts SET balance_base_units = v_fee_bal, updated_at = now() WHERE id = v_fee_acc;

  INSERT INTO public.escrow_transactions (
    competition_id, user_id, tx_type, chain_id, contract_address, tx_hash, status, confirmations, idempotency_key, confirmed_at
  ) VALUES (
    p_competition_id, p_user_id, 'entry', 84532, lower(p_escrow_contract_address), lower(p_tx_hash),
    'confirmed', 12, 'escrow_tx:' || trim(p_idempotency_key), now()
  )
  ON CONFLICT (idempotency_key) DO NOTHING;

  RETURN v_journal_id;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_usdc_competition_entry_to_escrow(UUID, UUID, BIGINT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_usdc_competition_entry_to_escrow(UUID, UUID, BIGINT, TEXT, TEXT, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.record_usdc_admin_prize_contribution(
  p_admin_user_id UUID,
  p_competition_id UUID,
  p_gross_amount_base_units BIGINT,
  p_admin_wallet_address TEXT,
  p_escrow_contract_address TEXT,
  p_tx_hash TEXT,
  p_idempotency_key TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_existing UUID;
  v_ext_acc UUID;
  v_admin_pool_acc UUID;
  v_fee_acc UUID;
  v_ext_bal BIGINT;
  v_admin_pool_bal BIGINT;
  v_fee_bal BIGINT;
  v_prev_gross BIGINT := 0;
  v_prev_fee BIGINT := 0;
  v_new_total_fee BIGINT := 0;
  v_fee BIGINT;
  v_net BIGINT;
  v_journal_id UUID;
BEGIN
  IF v_caller_role <> 'service_role' AND auth.role() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_gross_amount_base_units IS NULL OR p_gross_amount_base_units <= 0 THEN
    RAISE EXCEPTION 'Admin contribution amount must be positive' USING ERRCODE = '22023';
  END IF;
  IF p_admin_wallet_address IS NULL OR p_admin_wallet_address !~ '^0x[a-fA-F0-9]{40}$' THEN
    RAISE EXCEPTION 'Valid admin wallet address is required' USING ERRCODE = '22023';
  END IF;
  IF p_escrow_contract_address IS NULL OR p_escrow_contract_address !~ '^0x[a-fA-F0-9]{40}$' THEN
    RAISE EXCEPTION 'Valid CompetitionEscrow contract address is required' USING ERRCODE = '22023';
  END IF;
  IF p_tx_hash IS NULL OR p_tx_hash !~ '^0x[a-fA-F0-9]{64}$' THEN
    RAISE EXCEPTION 'Confirmed Base Sepolia admin funding tx_hash is required' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('usdc_comp_pool:' || p_competition_id::text));

  SELECT id INTO v_existing FROM public.usdc_journal_entries WHERE idempotency_key = trim(p_idempotency_key);
  IF FOUND THEN
    RETURN v_existing;
  END IF;

  -- Mandatory 5% (500 bps) platform fee applies to total gross funding (participant entries + admin contributions).
  SELECT
    coalesce(sum(
      CASE
        WHEN entry_type = 'competition_pool_transfer' THEN coalesce((metadata->>'stakeBaseUnits')::bigint, 0)
        WHEN entry_type = 'admin_prize_contribution' THEN coalesce((metadata->>'adminGrossBaseUnits')::bigint, 0)
        WHEN entry_type = 'competition_refund' AND metadata->>'refundType' = 'cancelled_competition_100pct'
          THEN -coalesce((metadata->>'stakeBaseUnits')::bigint, 0)
        WHEN entry_type = 'admin_prize_refund'
          THEN -coalesce((metadata->>'adminGrossBaseUnits')::bigint, 0)
        ELSE 0
      END
    ), 0),
    coalesce(sum(
      CASE
        WHEN entry_type IN ('competition_pool_transfer', 'admin_prize_contribution')
          THEN coalesce((metadata->>'platformFeeBaseUnits')::bigint, 0)
        WHEN entry_type IN ('competition_refund', 'admin_prize_refund')
          THEN -coalesce((metadata->>'feeReversedBaseUnits')::bigint, 0)
        ELSE 0
      END
    ), 0)
  INTO v_prev_gross, v_prev_fee
  FROM public.usdc_journal_entries
  WHERE competition_id = p_competition_id;

  v_prev_gross := GREATEST(0, v_prev_gross);
  v_prev_fee := GREATEST(0, v_prev_fee);
  v_new_total_fee := ((v_prev_gross + p_gross_amount_base_units) * 500) / 10000;
  v_fee := GREATEST(0, v_new_total_fee - v_prev_fee);
  v_net := p_gross_amount_base_units - v_fee;

  v_ext_acc := public.ensure_usdc_account('external_chain_settlement', NULL, NULL);
  v_admin_pool_acc := public.ensure_usdc_account('competition_admin_pool', NULL, p_competition_id);
  v_fee_acc := public.ensure_usdc_account('platform_fee_treasury', NULL, NULL);

  PERFORM 1 FROM public.usdc_accounts WHERE id IN (v_ext_acc, v_admin_pool_acc, v_fee_acc) ORDER BY id FOR UPDATE;

  SELECT balance_base_units INTO v_ext_bal FROM public.usdc_accounts WHERE id = v_ext_acc;
  SELECT balance_base_units INTO v_admin_pool_bal FROM public.usdc_accounts WHERE id = v_admin_pool_acc;
  SELECT balance_base_units INTO v_fee_bal FROM public.usdc_accounts WHERE id = v_fee_acc;

  v_ext_bal := v_ext_bal - p_gross_amount_base_units;
  v_admin_pool_bal := v_admin_pool_bal + v_net;
  v_fee_bal := v_fee_bal + v_fee;

  INSERT INTO public.usdc_journal_entries (entry_type, idempotency_key, competition_id, tx_hash, chain_id, metadata, created_by)
  VALUES (
    'admin_prize_contribution',
    trim(p_idempotency_key),
    p_competition_id,
    lower(p_tx_hash),
    84532,
    jsonb_build_object(
      'adminGrossBaseUnits', p_gross_amount_base_units,
      'netPoolBaseUnits', v_net,
      'platformFeeBaseUnits', v_fee,
      'adminWallet', lower(p_admin_wallet_address),
      'escrowContract', lower(p_escrow_contract_address)
    ),
    p_admin_user_id
  )
  RETURNING id INTO v_journal_id;

  INSERT INTO public.usdc_ledger_lines (journal_entry_id, account_id, direction, amount_base_units, balance_after_base_units)
  VALUES
    (v_journal_id, v_ext_acc, 'debit', p_gross_amount_base_units, v_ext_bal),
    (v_journal_id, v_admin_pool_acc, 'credit', v_net, v_admin_pool_bal);

  IF v_fee > 0 THEN
    INSERT INTO public.usdc_ledger_lines (journal_entry_id, account_id, direction, amount_base_units, balance_after_base_units)
    VALUES (v_journal_id, v_fee_acc, 'credit', v_fee, v_fee_bal);
  END IF;

  UPDATE public.usdc_accounts SET balance_base_units = v_ext_bal, updated_at = now() WHERE id = v_ext_acc;
  UPDATE public.usdc_accounts SET balance_base_units = v_admin_pool_bal, updated_at = now() WHERE id = v_admin_pool_acc;
  UPDATE public.usdc_accounts SET balance_base_units = v_fee_bal, updated_at = now() WHERE id = v_fee_acc;

  INSERT INTO public.escrow_transactions (
    competition_id, user_id, tx_type, chain_id, contract_address, tx_hash, status, confirmations, idempotency_key, confirmed_at
  ) VALUES (
    p_competition_id, p_admin_user_id, 'admin_fund', 84532, lower(p_escrow_contract_address), lower(p_tx_hash),
    'confirmed', 12, 'escrow_tx:' || trim(p_idempotency_key), now()
  )
  ON CONFLICT (idempotency_key) DO NOTHING;

  RETURN v_journal_id;
END;
$$;

REVOKE ALL ON FUNCTION public.record_usdc_admin_prize_contribution(UUID, UUID, BIGINT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_usdc_admin_prize_contribution(UUID, UUID, BIGINT, TEXT, TEXT, TEXT, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.refund_usdc_admin_prize_contribution(
  p_admin_user_id UUID,
  p_competition_id UUID,
  p_gross_amount_base_units BIGINT,
  p_tx_hash TEXT,
  p_idempotency_key TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_existing UUID;
  v_ext_acc UUID;
  v_admin_pool_acc UUID;
  v_fee_acc UUID;
  v_ext_bal BIGINT;
  v_admin_pool_bal BIGINT;
  v_fee_bal BIGINT;
  v_net_target BIGINT;
  v_pool_debit BIGINT;
  v_fee_debit BIGINT;
  v_journal_id UUID;
BEGIN
  IF v_caller_role <> 'service_role' AND auth.role() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_gross_amount_base_units IS NULL OR p_gross_amount_base_units <= 0 THEN
    RAISE EXCEPTION 'Admin refund amount must be positive' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('usdc_comp_pool:' || p_competition_id::text));

  SELECT id INTO v_existing FROM public.usdc_journal_entries WHERE idempotency_key = trim(p_idempotency_key);
  IF FOUND THEN
    RETURN v_existing;
  END IF;

  v_ext_acc := public.ensure_usdc_account('external_chain_settlement', NULL, NULL);
  v_admin_pool_acc := public.ensure_usdc_account('competition_admin_pool', NULL, p_competition_id);
  v_fee_acc := public.ensure_usdc_account('platform_fee_treasury', NULL, NULL);

  PERFORM 1 FROM public.usdc_accounts WHERE id IN (v_ext_acc, v_admin_pool_acc, v_fee_acc) ORDER BY id FOR UPDATE;
  SELECT balance_base_units INTO v_ext_bal FROM public.usdc_accounts WHERE id = v_ext_acc;
  SELECT balance_base_units INTO v_admin_pool_bal FROM public.usdc_accounts WHERE id = v_admin_pool_acc;
  SELECT balance_base_units INTO v_fee_bal FROM public.usdc_accounts WHERE id = v_fee_acc;

  IF (v_admin_pool_bal + v_fee_bal) < p_gross_amount_base_units THEN
    RAISE EXCEPTION 'Insufficient admin pool or fee balance for 100%% cancellation refund' USING ERRCODE = '22023';
  END IF;

  v_net_target := p_gross_amount_base_units - ((p_gross_amount_base_units * 500) / 10000);
  v_pool_debit := LEAST(v_admin_pool_bal, v_net_target);
  v_fee_debit := p_gross_amount_base_units - v_pool_debit;
  IF v_fee_debit > v_fee_bal THEN
    v_fee_debit := v_fee_bal;
    v_pool_debit := p_gross_amount_base_units - v_fee_debit;
  END IF;

  v_admin_pool_bal := v_admin_pool_bal - v_pool_debit;
  v_fee_bal := v_fee_bal - v_fee_debit;
  v_ext_bal := v_ext_bal + p_gross_amount_base_units;

  INSERT INTO public.usdc_journal_entries (entry_type, idempotency_key, competition_id, tx_hash, chain_id, metadata, created_by)
  VALUES (
    'admin_prize_refund',
    trim(p_idempotency_key),
    p_competition_id,
    NULLIF(lower(p_tx_hash), ''),
    84532,
    jsonb_build_object(
      'refundType', 'cancelled_competition_admin_100pct',
      'adminGrossBaseUnits', p_gross_amount_base_units,
      'feeReversedBaseUnits', v_fee_debit
    ),
    p_admin_user_id
  )
  RETURNING id INTO v_journal_id;

  IF v_pool_debit > 0 THEN
    INSERT INTO public.usdc_ledger_lines (journal_entry_id, account_id, direction, amount_base_units, balance_after_base_units)
    VALUES (v_journal_id, v_admin_pool_acc, 'debit', v_pool_debit, v_admin_pool_bal);
  END IF;
  IF v_fee_debit > 0 THEN
    INSERT INTO public.usdc_ledger_lines (journal_entry_id, account_id, direction, amount_base_units, balance_after_base_units)
    VALUES (v_journal_id, v_fee_acc, 'debit', v_fee_debit, v_fee_bal);
  END IF;
  INSERT INTO public.usdc_ledger_lines (journal_entry_id, account_id, direction, amount_base_units, balance_after_base_units)
  VALUES (v_journal_id, v_ext_acc, 'credit', p_gross_amount_base_units, v_ext_bal);

  UPDATE public.usdc_accounts SET balance_base_units = v_admin_pool_bal, updated_at = now() WHERE id = v_admin_pool_acc;
  UPDATE public.usdc_accounts SET balance_base_units = v_fee_bal, updated_at = now() WHERE id = v_fee_acc;
  UPDATE public.usdc_accounts SET balance_base_units = v_ext_bal, updated_at = now() WHERE id = v_ext_acc;

  RETURN v_journal_id;
END;
$$;

REVOKE ALL ON FUNCTION public.refund_usdc_admin_prize_contribution(UUID, UUID, BIGINT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_usdc_admin_prize_contribution(UUID, UUID, BIGINT, TEXT, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.credit_usdc_competition_prize(
  p_user_id UUID,
  p_competition_id UUID,
  p_amount_base_units BIGINT,
  p_tx_hash TEXT,
  p_idempotency_key TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_existing UUID;
  v_entry_pool_acc UUID;
  v_admin_pool_acc UUID;
  v_ext_acc UUID;
  v_user_acc UUID;
  v_entry_pool_bal BIGINT;
  v_admin_pool_bal BIGINT;
  v_ext_bal BIGINT;
  v_user_bal BIGINT;
  v_from_entry BIGINT := 0;
  v_from_admin BIGINT := 0;
  v_from_ext BIGINT := 0;
  v_rem BIGINT;
  v_journal_id UUID;
BEGIN
  IF v_caller_role <> 'service_role' AND auth.role() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_amount_base_units IS NULL OR p_amount_base_units <= 0 THEN
    RAISE EXCEPTION 'Prize amount must be positive' USING ERRCODE = '22023';
  END IF;
  IF p_tx_hash IS NULL OR p_tx_hash !~ '^0x[a-fA-F0-9]{64}$' THEN
    RAISE EXCEPTION 'Valid settlement/claim tx_hash is required' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('usdc_comp_pool:' || p_competition_id::text));
  PERFORM pg_advisory_xact_lock(hashtext('usdc_prize:' || p_user_id::text || ':' || p_competition_id::text));

  SELECT id INTO v_existing FROM public.usdc_journal_entries WHERE idempotency_key = trim(p_idempotency_key);
  IF FOUND THEN
    RETURN v_existing;
  END IF;

  v_entry_pool_acc := public.ensure_usdc_account('competition_entry_pool', NULL, p_competition_id);
  v_admin_pool_acc := public.ensure_usdc_account('competition_admin_pool', NULL, p_competition_id);
  v_ext_acc := public.ensure_usdc_account('external_chain_settlement', NULL, NULL);
  v_user_acc := public.ensure_usdc_account('user_available', p_user_id, NULL);

  PERFORM 1 FROM public.usdc_accounts WHERE id IN (v_entry_pool_acc, v_admin_pool_acc, v_ext_acc, v_user_acc) ORDER BY id FOR UPDATE;
  SELECT balance_base_units INTO v_entry_pool_bal FROM public.usdc_accounts WHERE id = v_entry_pool_acc;
  SELECT balance_base_units INTO v_admin_pool_bal FROM public.usdc_accounts WHERE id = v_admin_pool_acc;
  SELECT balance_base_units INTO v_ext_bal FROM public.usdc_accounts WHERE id = v_ext_acc;
  SELECT balance_base_units INTO v_user_bal FROM public.usdc_accounts WHERE id = v_user_acc;

  -- Drain custodial competition pools first so liabilities are never double-counted in reconcile_usdc_treasury.
  -- Any remainder above custodial pools comes from external_chain_settlement (e.g. external-wallet entrants).
  v_rem := p_amount_base_units;
  v_from_entry := LEAST(GREATEST(v_entry_pool_bal, 0), v_rem);
  v_rem := v_rem - v_from_entry;
  v_from_admin := LEAST(GREATEST(v_admin_pool_bal, 0), v_rem);
  v_rem := v_rem - v_from_admin;
  v_from_ext := v_rem;

  v_entry_pool_bal := v_entry_pool_bal - v_from_entry;
  v_admin_pool_bal := v_admin_pool_bal - v_from_admin;
  v_ext_bal := v_ext_bal - v_from_ext;
  v_user_bal := v_user_bal + p_amount_base_units;

  INSERT INTO public.usdc_journal_entries (entry_type, idempotency_key, competition_id, tx_hash, chain_id, metadata, created_by)
  VALUES (
    'prize_settlement',
    trim(p_idempotency_key),
    p_competition_id,
    lower(p_tx_hash),
    84532,
    jsonb_build_object(
      'prizeBaseUnits', p_amount_base_units,
      'debitedEntryPoolBaseUnits', v_from_entry,
      'debitedAdminPoolBaseUnits', v_from_admin,
      'debitedExternalBaseUnits', v_from_ext
    ),
    p_user_id
  )
  RETURNING id INTO v_journal_id;

  IF v_from_entry > 0 THEN
    INSERT INTO public.usdc_ledger_lines (journal_entry_id, account_id, direction, amount_base_units, balance_after_base_units)
    VALUES (v_journal_id, v_entry_pool_acc, 'debit', v_from_entry, v_entry_pool_bal);
  END IF;
  IF v_from_admin > 0 THEN
    INSERT INTO public.usdc_ledger_lines (journal_entry_id, account_id, direction, amount_base_units, balance_after_base_units)
    VALUES (v_journal_id, v_admin_pool_acc, 'debit', v_from_admin, v_admin_pool_bal);
  END IF;
  IF v_from_ext > 0 THEN
    INSERT INTO public.usdc_ledger_lines (journal_entry_id, account_id, direction, amount_base_units, balance_after_base_units)
    VALUES (v_journal_id, v_ext_acc, 'debit', v_from_ext, v_ext_bal);
  END IF;
  INSERT INTO public.usdc_ledger_lines (journal_entry_id, account_id, direction, amount_base_units, balance_after_base_units)
  VALUES (v_journal_id, v_user_acc, 'credit', p_amount_base_units, v_user_bal);

  IF v_from_entry > 0 THEN
    UPDATE public.usdc_accounts SET balance_base_units = v_entry_pool_bal, updated_at = now() WHERE id = v_entry_pool_acc;
  END IF;
  IF v_from_admin > 0 THEN
    UPDATE public.usdc_accounts SET balance_base_units = v_admin_pool_bal, updated_at = now() WHERE id = v_admin_pool_acc;
  END IF;
  IF v_from_ext > 0 THEN
    UPDATE public.usdc_accounts SET balance_base_units = v_ext_bal, updated_at = now() WHERE id = v_ext_acc;
  END IF;
  UPDATE public.usdc_accounts SET balance_base_units = v_user_bal, updated_at = now() WHERE id = v_user_acc;

  RETURN v_journal_id;
END;
$$;

REVOKE ALL ON FUNCTION public.credit_usdc_competition_prize(UUID, UUID, BIGINT, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.credit_usdc_competition_prize(UUID, UUID, BIGINT, TEXT, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.refund_usdc_competition_entry(
  p_user_id UUID,
  p_competition_id UUID,
  p_stake_base_units BIGINT,
  p_already_in_pool BOOLEAN,
  p_tx_hash TEXT,
  p_idempotency_key TEXT
)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_existing UUID;
  v_avail_acc UUID;
  v_res_acc UUID;
  v_pool_acc UUID;
  v_fee_acc UUID;
  v_avail_bal BIGINT;
  v_res_bal BIGINT;
  v_pool_bal BIGINT;
  v_fee_bal BIGINT;
  v_fee BIGINT;
  v_net BIGINT;
  v_net_target BIGINT;
  v_journal_id UUID;
BEGIN
  IF v_caller_role <> 'service_role' AND auth.role() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_stake_base_units IS NULL OR p_stake_base_units <= 0 THEN
    RAISE EXCEPTION 'Refund amount must be positive' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('usdc_comp_pool:' || p_competition_id::text));
  PERFORM pg_advisory_xact_lock(hashtext('usdc_refund:' || p_user_id::text || ':' || p_competition_id::text));

  SELECT id INTO v_existing FROM public.usdc_journal_entries WHERE idempotency_key = trim(p_idempotency_key);
  IF FOUND THEN
    RETURN v_existing;
  END IF;

  v_avail_acc := public.ensure_usdc_account('user_available', p_user_id, NULL);

  IF p_already_in_pool IS NOT TRUE THEN
    v_res_acc := public.ensure_usdc_account('user_reserved', p_user_id, NULL);
    PERFORM 1 FROM public.usdc_accounts WHERE id IN (v_avail_acc, v_res_acc) ORDER BY id FOR UPDATE;
    SELECT balance_base_units INTO v_avail_bal FROM public.usdc_accounts WHERE id = v_avail_acc;
    SELECT balance_base_units INTO v_res_bal FROM public.usdc_accounts WHERE id = v_res_acc;

    IF v_res_bal < p_stake_base_units THEN
      RAISE EXCEPTION 'Insufficient reserved balance for refund' USING ERRCODE = '22023';
    END IF;

    v_res_bal := v_res_bal - p_stake_base_units;
    v_avail_bal := v_avail_bal + p_stake_base_units;

    INSERT INTO public.usdc_journal_entries (entry_type, idempotency_key, competition_id, tx_hash, chain_id, metadata, created_by)
    VALUES ('competition_refund', trim(p_idempotency_key), p_competition_id, NULLIF(lower(p_tx_hash), ''), 84532, jsonb_build_object('refundType', 'reservation_release', 'stakeBaseUnits', p_stake_base_units), p_user_id)
    RETURNING id INTO v_journal_id;

    INSERT INTO public.usdc_ledger_lines (journal_entry_id, account_id, direction, amount_base_units, balance_after_base_units)
    VALUES
      (v_journal_id, v_res_acc, 'debit', p_stake_base_units, v_res_bal),
      (v_journal_id, v_avail_acc, 'credit', p_stake_base_units, v_avail_bal);

    UPDATE public.usdc_accounts SET balance_base_units = v_res_bal, updated_at = now() WHERE id = v_res_acc;
    UPDATE public.usdc_accounts SET balance_base_units = v_avail_bal, updated_at = now() WHERE id = v_avail_acc;
  ELSE
    -- 100% refund from competition pool + withheld 5% platform fee (0% fee retained on cancel; rounding-safe)
    v_pool_acc := public.ensure_usdc_account('competition_entry_pool', NULL, p_competition_id);
    v_fee_acc := public.ensure_usdc_account('platform_fee_treasury', NULL, NULL);

    PERFORM 1 FROM public.usdc_accounts WHERE id IN (v_avail_acc, v_pool_acc, v_fee_acc) ORDER BY id FOR UPDATE;
    SELECT balance_base_units INTO v_avail_bal FROM public.usdc_accounts WHERE id = v_avail_acc;
    SELECT balance_base_units INTO v_pool_bal FROM public.usdc_accounts WHERE id = v_pool_acc;
    SELECT balance_base_units INTO v_fee_bal FROM public.usdc_accounts WHERE id = v_fee_acc;

    IF (v_pool_bal + v_fee_bal) < p_stake_base_units THEN
      RAISE EXCEPTION 'Insufficient competition pool or fee balance for 100%% refund' USING ERRCODE = '22023';
    END IF;

    v_net_target := p_stake_base_units - ((p_stake_base_units * 500) / 10000);
    v_net := LEAST(v_pool_bal, v_net_target);
    v_fee := p_stake_base_units - v_net;
    IF v_fee > v_fee_bal THEN
      v_fee := v_fee_bal;
      v_net := p_stake_base_units - v_fee;
    END IF;

    v_pool_bal := v_pool_bal - v_net;
    v_fee_bal := v_fee_bal - v_fee;
    v_avail_bal := v_avail_bal + p_stake_base_units;

    INSERT INTO public.usdc_journal_entries (entry_type, idempotency_key, competition_id, tx_hash, chain_id, metadata, created_by)
    VALUES ('competition_refund', trim(p_idempotency_key), p_competition_id, NULLIF(lower(p_tx_hash), ''), 84532, jsonb_build_object('refundType', 'cancelled_competition_100pct', 'stakeBaseUnits', p_stake_base_units, 'feeReversedBaseUnits', v_fee), p_user_id)
    RETURNING id INTO v_journal_id;

    IF v_net > 0 THEN
      INSERT INTO public.usdc_ledger_lines (journal_entry_id, account_id, direction, amount_base_units, balance_after_base_units)
      VALUES (v_journal_id, v_pool_acc, 'debit', v_net, v_pool_bal);
    END IF;
    INSERT INTO public.usdc_ledger_lines (journal_entry_id, account_id, direction, amount_base_units, balance_after_base_units)
    VALUES (v_journal_id, v_avail_acc, 'credit', p_stake_base_units, v_avail_bal);

    IF v_fee > 0 THEN
      INSERT INTO public.usdc_ledger_lines (journal_entry_id, account_id, direction, amount_base_units, balance_after_base_units)
      VALUES (v_journal_id, v_fee_acc, 'debit', v_fee, v_fee_bal);
    END IF;

    UPDATE public.usdc_accounts SET balance_base_units = v_pool_bal, updated_at = now() WHERE id = v_pool_acc;
    UPDATE public.usdc_accounts SET balance_base_units = v_fee_bal, updated_at = now() WHERE id = v_fee_acc;
    UPDATE public.usdc_accounts SET balance_base_units = v_avail_bal, updated_at = now() WHERE id = v_avail_acc;
  END IF;

  RETURN v_journal_id;
END;
$$;

REVOKE ALL ON FUNCTION public.refund_usdc_competition_entry(UUID, UUID, BIGINT, BOOLEAN, TEXT, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.refund_usdc_competition_entry(UUID, UUID, BIGINT, BOOLEAN, TEXT, TEXT) TO service_role;

COMMIT;
