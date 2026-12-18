-- Additive Migration (requires explicit approval before applying to remote Supabase):
-- Completes Base Sepolia (84532) Turnkey concurrency-safe provisioning, WebAuthn passkey
-- credential metadata, single-use participant transaction authorizations, atomic pending
-- paid competition entry reservation, and cumulative CompetitionEscrow prize claim credit.
--
-- SECURITY:
-- - NO private keys, seed phrases, mnemonics, xprv/tprv, or signed raw transaction bytes.
-- - Does NOT modify auth.users, existing balances, existing competitions, or existing entries.
-- - Does NOT alter public.join_competition (public paid entries remain disabled there).

BEGIN;

-- ---------------------------------------------------------------------------
-- 1) Concurrency-safe Turnkey provisioning lease & root user public reference
-- ---------------------------------------------------------------------------
ALTER TABLE public.wallet_accounts
  ADD COLUMN IF NOT EXISTS provider_root_user_id TEXT,
  ADD COLUMN IF NOT EXISTS provisioning_lease_id UUID,
  ADD COLUMN IF NOT EXISTS provisioning_lease_expires_at TIMESTAMPTZ;

ALTER TABLE public.wallet_accounts
  DROP CONSTRAINT IF EXISTS wallet_accounts_turnkey_root_ref_chk;
ALTER TABLE public.wallet_accounts
  ADD CONSTRAINT wallet_accounts_turnkey_root_ref_chk CHECK (
    provider_root_user_id IS NULL OR provider_root_user_id !~* '(private|seed|mnemonic|xprv|tprv|BEGIN)'
  );

COMMENT ON COLUMN public.wallet_accounts.provider_root_user_id IS 'Turnkey sub-organization root user UUID (public reference only; never secret material).';
COMMENT ON COLUMN public.wallet_accounts.provisioning_lease_id IS 'Short-lived mutex lease preventing concurrent Turnkey sub-organization creation.';

CREATE OR REPLACE FUNCTION public.claim_turnkey_wallet_provisioning(
  p_user_id UUID,
  p_lease_seconds INTEGER DEFAULT 60
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_wallet public.wallet_accounts%ROWTYPE;
  v_dep_addr TEXT;
  v_lease UUID := gen_random_uuid();
  v_ttl INTEGER := GREATEST(15, LEAST(coalesce(p_lease_seconds, 60), 300));
BEGIN
  IF v_caller_role <> 'service_role' AND auth.role() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'User ID is required' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('wallet_provision:' || p_user_id::text));

  SELECT * INTO v_wallet
  FROM public.wallet_accounts
  WHERE user_id = p_user_id
  FOR UPDATE;

  SELECT deposit_address INTO v_dep_addr
  FROM public.usdc_deposit_addresses
  WHERE user_id = p_user_id AND chain_id = 84532
  FOR SHARE;

  IF v_wallet.id IS NOT NULL THEN
    IF v_wallet.status = 'disabled' THEN
      RETURN jsonb_build_object('outcome', 'disabled');
    END IF;
    IF v_wallet.chain_id <> 84532 THEN
      RETURN jsonb_build_object('outcome', 'reconcile', 'reason', 'wallet_chain_mismatch');
    END IF;
    IF v_wallet.address IS NOT NULL THEN
      IF v_wallet.status = 'ready' AND v_wallet.provider = 'turnkey'
         AND v_dep_addr IS NOT NULL AND lower(v_dep_addr) = lower(v_wallet.address) THEN
        RETURN jsonb_build_object('outcome', 'ready', 'address', v_wallet.address);
      END IF;
      RETURN jsonb_build_object('outcome', 'reconcile', 'reason', 'existing_address_mismatch');
    END IF;
    IF v_wallet.provider = 'turnkey' AND (
      v_wallet.provider_wallet_id IS NOT NULL
      OR v_wallet.provider_sub_org_id IS NOT NULL
      OR v_wallet.provider_user_id IS NOT NULL
      OR v_wallet.provisioning_state = 'provisioned'
    ) THEN
      RETURN jsonb_build_object('outcome', 'reconcile', 'reason', 'partial_turnkey_refs');
    END IF;
    IF v_wallet.provisioning_lease_id IS NOT NULL
       AND v_wallet.provisioning_lease_expires_at IS NOT NULL
       AND v_wallet.provisioning_lease_expires_at > now() THEN
      RETURN jsonb_build_object('outcome', 'in_progress');
    END IF;
  END IF;

  IF v_dep_addr IS NOT NULL THEN
    RETURN jsonb_build_object('outcome', 'reconcile', 'reason', 'existing_deposit_address');
  END IF;

  INSERT INTO public.wallet_accounts (
    user_id, provider, chain_id, status, provisioning_state,
    provisioning_lease_id, provisioning_lease_expires_at, updated_at
  ) VALUES (
    p_user_id, 'turnkey', 84532, 'pending', 'pending',
    v_lease, now() + make_interval(secs => v_ttl), now()
  )
  ON CONFLICT (user_id) DO UPDATE
  SET provider = 'turnkey',
      chain_id = 84532,
      status = 'pending',
      provisioning_state = 'pending',
      provisioning_lease_id = v_lease,
      provisioning_lease_expires_at = now() + make_interval(secs => v_ttl),
      updated_at = now();

  RETURN jsonb_build_object('outcome', 'claimed', 'leaseId', v_lease::text);
END;
$$;

REVOKE ALL ON FUNCTION public.claim_turnkey_wallet_provisioning(UUID, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_turnkey_wallet_provisioning(UUID, INTEGER) TO service_role;

-- ---------------------------------------------------------------------------
-- 2) WebAuthn passkey public metadata & single-use registration challenges
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.wallet_passkeys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  wallet_account_id UUID NOT NULL REFERENCES public.wallet_accounts(id) ON DELETE CASCADE,
  provider_sub_org_id TEXT NOT NULL,
  turnkey_user_id TEXT NOT NULL,
  turnkey_authenticator_id TEXT NOT NULL UNIQUE,
  credential_id TEXT NOT NULL UNIQUE CHECK (credential_id ~ '^[A-Za-z0-9_-]{1,2048}$'),
  rp_id TEXT NOT NULL CHECK (char_length(rp_id) BETWEEN 1 AND 253),
  authenticator_name TEXT NOT NULL CHECK (char_length(authenticator_name) BETWEEN 1 AND 120),
  transports TEXT[] NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  CONSTRAINT wallet_passkeys_no_secrets_chk CHECK (
    provider_sub_org_id !~* '(private|seed|mnemonic|xprv|tprv|BEGIN)'
    AND turnkey_user_id !~* '(private|seed|mnemonic|xprv|tprv|BEGIN)'
    AND turnkey_authenticator_id !~* '(private|seed|mnemonic|xprv|tprv|BEGIN)'
  )
);

CREATE INDEX IF NOT EXISTS wallet_passkeys_user_active_idx
  ON public.wallet_passkeys (user_id, status, created_at DESC);

ALTER TABLE public.wallet_passkeys ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "wallet_passkeys_owner_select" ON public.wallet_passkeys;
CREATE POLICY "wallet_passkeys_owner_select" ON public.wallet_passkeys
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "wallet_passkeys_service_all" ON public.wallet_passkeys;
CREATE POLICY "wallet_passkeys_service_all" ON public.wallet_passkeys
  FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');

CREATE TABLE IF NOT EXISTS public.wallet_passkey_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  challenge TEXT NOT NULL UNIQUE CHECK (challenge ~ '^[A-Za-z0-9_-]{32,128}$'),
  rp_id TEXT NOT NULL CHECK (char_length(rp_id) BETWEEN 1 AND 253),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS wallet_passkey_challenges_user_idx
  ON public.wallet_passkey_challenges (user_id, created_at DESC);

ALTER TABLE public.wallet_passkey_challenges ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "wallet_passkey_challenges_service_all" ON public.wallet_passkey_challenges;
CREATE POLICY "wallet_passkey_challenges_service_all" ON public.wallet_passkey_challenges
  FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');

-- ---------------------------------------------------------------------------
-- 3) Single-use participant transaction approval authorizations
--    Stores server-issued unsigned request parameters and digests ONLY
--    (never stores signed transaction bytes or private key material).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.wallet_tx_authorizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  wallet_account_id UUID NOT NULL REFERENCES public.wallet_accounts(id) ON DELETE RESTRICT,
  passkey_id UUID NOT NULL REFERENCES public.wallet_passkeys(id) ON DELETE RESTRICT,
  chain_id INTEGER NOT NULL DEFAULT 84532 CHECK (chain_id = 84532),
  wallet_address TEXT NOT NULL CHECK (wallet_address ~ '^0x[a-fA-F0-9]{40}$'),
  operation_kind TEXT NOT NULL CHECK (
    operation_kind IN ('approveEntry', 'enter', 'claim', 'claimAggregate', 'refund', 'withdraw')
  ),
  request_json JSONB NOT NULL,
  plan_digest TEXT NOT NULL CHECK (plan_digest ~ '^0x[a-fA-F0-9]{64}$'),
  review_digest TEXT NOT NULL CHECK (review_digest ~ '^0x[a-fA-F0-9]{64}$'),
  related_competition_id UUID REFERENCES public.competitions(id) ON DELETE RESTRICT,
  related_competition_ids UUID[],
  related_withdrawal_id UUID REFERENCES public.usdc_withdrawals(id) ON DELETE RESTRICT,
  status TEXT NOT NULL DEFAULT 'issued' CHECK (
    status IN ('issued', 'consuming', 'broadcasted', 'confirmed', 'expired', 'failed', 'cancelled')
  ),
  tx_hash TEXT UNIQUE CHECK (tx_hash IS NULL OR tx_hash ~ '^0x[a-fA-F0-9]{64}$'),
  turnkey_activity_id UUID,
  error_safe TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS wallet_tx_authorizations_user_idx
  ON public.wallet_tx_authorizations (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS wallet_tx_authorizations_status_idx
  ON public.wallet_tx_authorizations (status, expires_at);

ALTER TABLE public.wallet_tx_authorizations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "wallet_tx_auth_owner_select" ON public.wallet_tx_authorizations;
CREATE POLICY "wallet_tx_auth_owner_select" ON public.wallet_tx_authorizations
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "wallet_tx_auth_service_all" ON public.wallet_tx_authorizations;
CREATE POLICY "wallet_tx_auth_service_all" ON public.wallet_tx_authorizations
  FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');

CREATE OR REPLACE FUNCTION public.consume_wallet_tx_authorization(
  p_id UUID,
  p_user_id UUID,
  p_tx_hash TEXT,
  p_activity_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_auth public.wallet_tx_authorizations%ROWTYPE;
  v_hash TEXT := lower(trim(coalesce(p_tx_hash, '')));
BEGIN
  IF v_caller_role <> 'service_role' AND auth.role() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF v_hash !~ '^0x[a-fA-F0-9]{64}$' THEN
    RAISE EXCEPTION 'Valid 32-byte transaction hash is required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_auth
  FROM public.wallet_tx_authorizations
  WHERE id = p_id AND user_id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Transaction authorization not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_auth.status <> 'issued' OR v_auth.consumed_at IS NOT NULL OR v_auth.tx_hash IS NOT NULL THEN
    RAISE EXCEPTION 'Transaction authorization was already consumed (status: %)', v_auth.status
      USING ERRCODE = '22023';
  END IF;
  IF v_auth.expires_at <= now() THEN
    UPDATE public.wallet_tx_authorizations
    SET status = 'expired', updated_at = now()
    WHERE id = v_auth.id;
    RAISE EXCEPTION 'Transaction authorization has expired' USING ERRCODE = '22023';
  END IF;

  -- Bind withdrawal hash before broadcast so concurrent retries cannot double-spend
  -- and guard_bound_withdrawal prevents unverified release.
  IF v_auth.related_withdrawal_id IS NOT NULL THEN
    UPDATE public.usdc_withdrawals
    SET tx_hash = v_hash,
        status = 'queued',
        updated_at = now()
    WHERE id = v_auth.related_withdrawal_id
      AND user_id = p_user_id
      AND mfa_verified IS TRUE
      AND reserve_journal_entry_id IS NOT NULL
      AND tx_hash IS NULL
      AND status IN ('signing_disabled', 'queued')
      AND chain_id = 84532;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Linked withdrawal reservation is unavailable for binding' USING ERRCODE = '22023';
    END IF;
  END IF;

  UPDATE public.wallet_tx_authorizations
  SET status = 'consuming',
      tx_hash = v_hash,
      turnkey_activity_id = p_activity_id,
      consumed_at = now(),
      updated_at = now()
  WHERE id = v_auth.id;

  RETURN jsonb_build_object(
    'id', v_auth.id,
    'operationKind', v_auth.operation_kind,
    'txHash', v_hash,
    'relatedWithdrawalId', v_auth.related_withdrawal_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.consume_wallet_tx_authorization(UUID, UUID, TEXT, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.consume_wallet_tx_authorization(UUID, UUID, TEXT, UUID) TO service_role;

-- ---------------------------------------------------------------------------
-- 4) Atomic pending paid competition entry + USDC reservation
--    Called strictly from service_role when PAID_USDC_ENTRIES_ENABLED=true.
--    Entry remains 'pending' until confirm_verified_paid_entry sees >= 12 confs.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_pending_paid_competition_entry(
  p_user_id UUID,
  p_competition_id UUID,
  p_stake_base_units BIGINT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_comp public.competitions%ROWTYPE;
  v_existing public.entries%ROWTYPE;
  v_draft public.squads%ROWTYPE;
  v_snapshot_id UUID;
  v_entry_id UUID;
  v_journal_id UUID;
  v_coin_ids UUID[];
  v_total_fp INT;
  v_min_stake BIGINT;
  v_max_stake BIGINT;
  v_now TIMESTAMPTZ := timezone('utc', now());
BEGIN
  IF v_caller_role <> 'service_role' AND auth.role() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL OR p_competition_id IS NULL OR p_stake_base_units IS NULL OR p_stake_base_units <= 0 THEN
    RAISE EXCEPTION 'Valid user, competition, and positive stake are required' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_user_id::text || ':' || p_competition_id::text));

  SELECT * INTO v_comp
  FROM public.competitions
  WHERE id = p_competition_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Competition not found' USING ERRCODE = 'P0002';
  END IF;
  IF v_comp.escrow_competition_id IS NULL THEN
    RAISE EXCEPTION 'Competition is not linked to CompetitionEscrow' USING ERRCODE = '22023';
  END IF;

  PERFORM 1
  FROM public.wallet_accounts
  WHERE user_id = p_user_id AND status = 'ready' AND chain_id = 84532 AND address IS NOT NULL
  FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A ready Base Sepolia wallet is required before entering a paid competition' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_existing
  FROM public.entries
  WHERE competition_id = p_competition_id AND user_id = p_user_id
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.status = 'pending' AND v_existing.entry_stake = p_stake_base_units THEN
      RETURN jsonb_build_object(
        'entryId', v_existing.id,
        'squadId', v_existing.squad_id,
        'status', 'pending',
        'stakeBaseUnits', v_existing.entry_stake::text,
        'escrowCompetitionId', v_comp.escrow_competition_id::text,
        'alreadyExists', true
      );
    END IF;
    RAISE EXCEPTION 'An entry already exists for this competition (status: %)', v_existing.status
      USING ERRCODE = '22023';
  END IF;

  IF v_comp.is_published IS NOT TRUE THEN
    RAISE EXCEPTION 'Competition is not published' USING ERRCODE = '42501';
  END IF;
  IF v_comp.status <> 'registration_open' THEN
    RAISE EXCEPTION 'Competition registration is not open' USING ERRCODE = '22023';
  END IF;
  IF v_now < v_comp.registration_opens_at OR v_now > v_comp.registration_closes_at THEN
    RAISE EXCEPTION 'Competition registration window is closed' USING ERRCODE = '22023';
  END IF;
  IF v_comp.current_participants >= v_comp.max_participants THEN
    RAISE EXCEPTION 'Competition is full' USING ERRCODE = '22023';
  END IF;

  IF v_comp.max_entry_stake > v_comp.min_entry_stake AND v_comp.min_entry_stake > 0 THEN
    v_min_stake := (v_comp.min_entry_stake * 1000000)::bigint;
    v_max_stake := (v_comp.max_entry_stake * 1000000)::bigint;
  ELSE
    v_min_stake := v_comp.entry_fee;
    v_max_stake := v_comp.entry_fee;
  END IF;

  IF v_min_stake <= 0 OR p_stake_base_units < v_min_stake OR p_stake_base_units > v_max_stake THEN
    RAISE EXCEPTION 'Stake outside competition bounds (% .. %)', v_min_stake, v_max_stake
      USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_draft
  FROM public.squads
  WHERE user_id = p_user_id AND competition_id IS NULL AND is_snapshot = false
  ORDER BY updated_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'A saved draft squad is required before joining' USING ERRCODE = '22023';
  END IF;

  IF (SELECT count(*) FROM public.squad_coins sc WHERE sc.squad_id = v_draft.id AND sc.is_captain) <> 1
     OR NOT EXISTS (
       SELECT 1 FROM public.squad_coins sc
       WHERE sc.squad_id = v_draft.id AND sc.is_captain AND sc.coin_id = v_draft.captain_coin_id
     ) THEN
    RAISE EXCEPTION 'Draft squad captain is missing or inconsistent' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.squad_coins sc WHERE sc.squad_id = v_draft.id AND sc.role <> 'starter') THEN
    RAISE EXCEPTION 'Draft squad must use the 5-tier starter format' USING ERRCODE = '22023';
  END IF;

  SELECT array_agg(sc.coin_id) INTO v_coin_ids
  FROM public.squad_coins sc
  WHERE sc.squad_id = v_draft.id;

  v_total_fp := public.assert_five_tier_team(v_coin_ids, v_draft.captain_coin_id);

  INSERT INTO public.squads (user_id, competition_id, name, captain_coin_id, total_fp, is_snapshot)
  VALUES (
    p_user_id, p_competition_id, coalesce(v_draft.name, 'Competition Squad'),
    v_draft.captain_coin_id, v_total_fp, true
  )
  RETURNING id INTO v_snapshot_id;

  INSERT INTO public.squad_coins (squad_id, coin_id, category, fp_price_snapshot, is_captain, role, tier)
  SELECT v_snapshot_id, sc.coin_id, c.category, c.fp_price, sc.is_captain, 'starter', c.tier
  FROM public.squad_coins sc
  JOIN public.coins c ON c.id = sc.coin_id
  WHERE sc.squad_id = v_draft.id;

  INSERT INTO public.entries (competition_id, user_id, squad_id, entry_stake, status)
  VALUES (p_competition_id, p_user_id, v_snapshot_id, p_stake_base_units, 'pending')
  RETURNING id INTO v_entry_id;

  UPDATE public.competitions
  SET current_participants = (
    SELECT count(*)::int FROM public.entries e
    WHERE e.competition_id = p_competition_id AND e.status IN ('pending', 'confirmed')
  )
  WHERE id = p_competition_id;

  v_journal_id := public.reserve_usdc_competition_entry(
    p_user_id,
    p_competition_id,
    p_stake_base_units,
    v_min_stake,
    v_max_stake,
    format('inapp_comp_entry:%s:%s:reserve', p_competition_id::text, p_user_id::text)
  );

  RETURN jsonb_build_object(
    'entryId', v_entry_id,
    'squadId', v_snapshot_id,
    'status', 'pending',
    'stakeBaseUnits', p_stake_base_units::text,
    'escrowCompetitionId', v_comp.escrow_competition_id::text,
    'reserveJournalId', v_journal_id::text,
    'alreadyExists', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_pending_paid_competition_entry(UUID, UUID, BIGINT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_pending_paid_competition_entry(UUID, UUID, BIGINT) TO service_role;

-- ---------------------------------------------------------------------------
-- 5) Cumulative CompetitionEscrow.claimPrize() reconciliation
--    Allows a single PrizeClaimed tx_hash to credit multiple settled
--    competitions whose allocations sum EXACTLY to the verified on-chain total.
-- ---------------------------------------------------------------------------
ALTER TABLE public.competition_prize_claims
  DROP CONSTRAINT IF EXISTS competition_prize_claims_claim_tx_hash_key;

CREATE UNIQUE INDEX IF NOT EXISTS competition_prize_claims_comp_tx_uidx
  ON public.competition_prize_claims (competition_id, lower(claim_tx_hash))
  WHERE claim_tx_hash IS NOT NULL;

CREATE OR REPLACE FUNCTION public.verify_and_credit_aggregate_competition_prizes(
  p_competition_ids UUID[],
  p_winner_address TEXT,
  p_user_id UUID,
  p_claimed_amount_base_units BIGINT,
  p_tx_hash TEXT,
  p_log_index INTEGER
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_hash TEXT := lower(trim(coalesce(p_tx_hash, '')));
  v_winner TEXT := lower(trim(coalesce(p_winner_address, '')));
  v_claim public.competition_prize_claims%ROWTYPE;
  v_total BIGINT := 0;
  v_count INT := 0;
  v_already_credited INT := 0;
  v_journal_id UUID;
  v_journals TEXT[] := '{}';
  v_comp_ids UUID[] := '{}';
  v_idemp TEXT;
  v_other_count INT := 0;
BEGIN
  IF v_caller_role <> 'service_role' AND auth.role() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_user_id IS NULL OR v_winner !~ '^0x[a-f0-9]{40}$' OR v_hash !~ '^0x[a-f0-9]{64}$'
     OR p_log_index IS NULL OR p_log_index < 0
     OR p_claimed_amount_base_units IS NULL OR p_claimed_amount_base_units <= 0
     OR p_competition_ids IS NULL OR array_length(p_competition_ids, 1) IS NULL THEN
    RAISE EXCEPTION 'Invalid aggregate prize claim verification input' USING ERRCODE = '22023';
  END IF;

  SELECT count(DISTINCT cid) INTO v_count FROM unnest(p_competition_ids) AS cid;
  IF v_count <> array_length(p_competition_ids, 1) THEN
    RAISE EXCEPTION 'Duplicate competition IDs in aggregate prize claim' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('prize_claim_agg:' || p_user_id::text || ':' || v_winner));

  -- Lock all prize claims for this winner wallet in deterministic order.
  PERFORM 1
  FROM public.competition_prize_claims
  WHERE user_id = p_user_id AND lower(winner_address) = v_winner
  ORDER BY id
  FOR UPDATE;

  -- Reject if any requested claim is missing, belongs to a different tx, or if another uncredited
  -- claimable allocation exists (claimPrize() drains the full cumulative claimablePrizes balance).
  SELECT count(*) INTO v_other_count
  FROM public.competition_prize_claims
  WHERE user_id = p_user_id
    AND lower(winner_address) = v_winner
    AND status = 'claimable'
    AND NOT (competition_id = ANY(p_competition_ids));
  IF v_other_count > 0 THEN
    RAISE EXCEPTION 'Aggregate claim must include all % remaining claimable competition allocations', v_other_count
      USING ERRCODE = '22023';
  END IF;

  v_count := 0;
  FOR v_claim IN
    SELECT *
    FROM public.competition_prize_claims
    WHERE competition_id = ANY(p_competition_ids)
      AND user_id = p_user_id
      AND lower(winner_address) = v_winner
    ORDER BY id
  LOOP
    v_count := v_count + 1;
    IF v_claim.claim_tx_hash IS NOT NULL AND lower(v_claim.claim_tx_hash) <> v_hash THEN
      RAISE EXCEPTION 'Prize claim % is already linked to a different claim transaction', v_claim.id
        USING ERRCODE = '22023';
    END IF;
    v_total := v_total + v_claim.amount_base_units;
    IF v_claim.status = 'claimed' AND v_claim.credit_status = 'credited' AND lower(v_claim.claim_tx_hash) = v_hash THEN
      v_already_credited := v_already_credited + 1;
    END IF;
  END LOOP;

  IF v_count <> array_length(p_competition_ids, 1) THEN
    RAISE EXCEPTION 'One or more prize allocations were not found for winner %', v_winner
      USING ERRCODE = 'P0002';
  END IF;

  IF v_total <> p_claimed_amount_base_units THEN
    RAISE EXCEPTION 'Aggregate allocated prizes (%) do not equal on-chain PrizeClaimed amount (%)',
      v_total, p_claimed_amount_base_units
      USING ERRCODE = '22023';
  END IF;

  IF v_already_credited = v_count THEN
    SELECT array_agg(credit_journal_entry_id::text ORDER BY id) INTO v_journals
    FROM public.competition_prize_claims
    WHERE competition_id = ANY(p_competition_ids) AND user_id = p_user_id AND lower(winner_address) = v_winner;
    RETURN jsonb_build_object(
      'status', 'already_credited',
      'count', v_count,
      'totalBaseUnits', v_total::text,
      'journalEntryIds', to_jsonb(coalesce(v_journals, '{}'::text[]))
    );
  END IF;

  FOR v_claim IN
    SELECT *
    FROM public.competition_prize_claims
    WHERE competition_id = ANY(p_competition_ids)
      AND user_id = p_user_id
      AND lower(winner_address) = v_winner
    ORDER BY id
  LOOP
    IF v_claim.status = 'claimed' AND v_claim.credit_status = 'credited' AND lower(v_claim.claim_tx_hash) = v_hash THEN
      v_journals := array_append(v_journals, v_claim.credit_journal_entry_id::text);
      v_comp_ids := array_append(v_comp_ids, v_claim.competition_id);
      CONTINUE;
    END IF;

    v_idemp := format('escrow_prize_credit:84532:%s:%s:%s', v_hash, p_log_index, v_claim.competition_id::text);
    v_journal_id := public.credit_usdc_competition_prize(
      p_user_id,
      v_claim.competition_id,
      v_claim.amount_base_units,
      v_hash,
      v_idemp
    );

    UPDATE public.competition_prize_claims
    SET status = 'claimed',
        claim_tx_hash = v_hash,
        claimed_at = coalesce(claimed_at, now()),
        credit_status = 'credited',
        credit_journal_entry_id = v_journal_id,
        credit_error = NULL,
        credited_at = now()
    WHERE id = v_claim.id;

    v_journals := array_append(v_journals, v_journal_id::text);
    v_comp_ids := array_append(v_comp_ids, v_claim.competition_id);
  END LOOP;

  RETURN jsonb_build_object(
    'status', 'credited',
    'count', v_count,
    'totalBaseUnits', v_total::text,
    'competitionIds', to_jsonb(v_comp_ids),
    'journalEntryIds', to_jsonb(v_journals)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.verify_and_credit_aggregate_competition_prizes(UUID[], TEXT, UUID, BIGINT, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_and_credit_aggregate_competition_prizes(UUID[], TEXT, UUID, BIGINT, TEXT, INTEGER) TO service_role;

NOTIFY pgrst, 'reload schema';

COMMIT;
