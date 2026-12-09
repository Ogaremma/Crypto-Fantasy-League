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

  RETURN jsonb_build_object(
    'userId', v_uid,
    'chainId', 84532,
    'availableBaseUnits', coalesce(v_avail, 0)::text,
    'reservedBaseUnits', coalesce(v_res, 0)::text,
    'withdrawalPendingBaseUnits', coalesce(v_pend, 0)::text,
    'depositAddress', v_deposit_addr,
    'withdrawals', v_withdrawals
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_usdc_wallet() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_usdc_wallet() TO authenticated, service_role;

COMMIT;
