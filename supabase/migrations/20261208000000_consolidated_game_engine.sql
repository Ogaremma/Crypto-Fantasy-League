-- Consolidated Game Engine Migration (UNAPPLIED — review before applying)
-- Adds:
-- 1) Starter vs Substitute role on squad_coins (only starters score; substitutes are reserves)
-- 2) Dedicated auditable FP wallets & append-only FP ledger (700 FP starting budget, separate from performance points and USDC)
-- 3) Unlimited authorized admin FP reward RPC with full audit trail (administrator_id, recipient_id, amount, reason, timestamp)
-- 4) Separate competition_prize_contributions table for verified on-chain admin prize contributions
-- 5) Updated default market-cap FP pricing config (mcap_log_v2: minFp=10, maxFp=250, BTC ~200-250 FP)

BEGIN;

-- ---------------------------------------------------------------------------
-- 1) Starters vs Substitutes on squad_coins
-- ---------------------------------------------------------------------------
ALTER TABLE public.squad_coins
  ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'starter'
  CHECK (role IN ('starter', 'substitute'));

-- Captain must always be a starter (enforced at DB level).
ALTER TABLE public.squad_coins
  DROP CONSTRAINT IF EXISTS squad_coins_captain_must_be_starter_chk;
ALTER TABLE public.squad_coins
  ADD CONSTRAINT squad_coins_captain_must_be_starter_chk
  CHECK (NOT (is_captain = true AND role = 'substitute'));

-- ---------------------------------------------------------------------------
-- 2) Dedicated Fantasy Points (FP) Wallet & Append-Only Ledger
--    Strictly separate from points_wallets (performance points) and USDC.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.fp_wallets (
  user_id UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  balance INTEGER NOT NULL DEFAULT 700,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.fp_wallets ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "fp_wallets_owner_select" ON public.fp_wallets;
CREATE POLICY "fp_wallets_owner_select" ON public.fp_wallets
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "fp_wallets_service_all" ON public.fp_wallets;
CREATE POLICY "fp_wallets_service_all" ON public.fp_wallets
  FOR ALL USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

CREATE TABLE IF NOT EXISTS public.fp_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  entry_type TEXT NOT NULL CHECK (
    entry_type IN ('starting_grant', 'earned', 'lost', 'admin_award', 'spent', 'refund', 'adjustment')
  ),
  delta INTEGER NOT NULL CHECK (delta <> 0),
  balance_after INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK (length(trim(reason)) >= 3),
  idempotency_key TEXT NOT NULL UNIQUE,
  actor_id UUID REFERENCES public.profiles(id),
  competition_id UUID REFERENCES public.competitions(id) ON DELETE SET NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT fp_ledger_admin_award_requires_actor_chk CHECK (
    entry_type <> 'admin_award' OR (actor_id IS NOT NULL AND delta > 0)
  )
);

CREATE INDEX IF NOT EXISTS fp_ledger_user_created_idx
  ON public.fp_ledger (user_id, created_at DESC);

ALTER TABLE public.fp_ledger ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "fp_ledger_owner_select" ON public.fp_ledger;
CREATE POLICY "fp_ledger_owner_select" ON public.fp_ledger
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "fp_ledger_service_all" ON public.fp_ledger;
CREATE POLICY "fp_ledger_service_all" ON public.fp_ledger
  FOR ALL USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

CREATE OR REPLACE FUNCTION public.prevent_fp_ledger_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'fp_ledger is append-only; use adjustment or refund entries';
END;
$$;

DROP TRIGGER IF EXISTS fp_ledger_no_mutation ON public.fp_ledger;
CREATE TRIGGER fp_ledger_no_mutation
BEFORE UPDATE OR DELETE ON public.fp_ledger
FOR EACH ROW EXECUTE FUNCTION public.prevent_fp_ledger_mutation();

CREATE OR REPLACE FUNCTION public.ensure_fp_wallet(p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inserted INTEGER := 0;
BEGIN
  INSERT INTO public.fp_wallets (user_id, balance)
  VALUES (p_user_id, 700)
  ON CONFLICT (user_id) DO NOTHING;

  GET DIAGNOSTICS v_inserted = ROW_COUNT;

  IF v_inserted > 0 THEN
    INSERT INTO public.fp_ledger (
      user_id, entry_type, delta, balance_after, reason, idempotency_key, actor_id
    ) VALUES (
      p_user_id,
      'starting_grant',
      700,
      700,
      'Initial 700 FP starting budget grant',
      'fp_starting_grant:' || p_user_id::text,
      NULL
    )
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.ensure_fp_wallet(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ensure_fp_wallet(UUID) TO service_role;

-- ---------------------------------------------------------------------------
-- 3) Authorized Admin FP Award RPC (no finite admin reward balance)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_award_fp(
  p_administrator_id UUID,
  p_recipient_id UUID,
  p_amount INTEGER,
  p_reason TEXT,
  p_idempotency_key TEXT,
  p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS public.fp_ledger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_admin_role TEXT;
  v_wallet public.fp_wallets%ROWTYPE;
  v_existing public.fp_ledger%ROWTYPE;
  v_row public.fp_ledger%ROWTYPE;
  v_balance INTEGER;
BEGIN
  IF v_caller_role <> 'service_role' THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_administrator_id IS NULL OR p_recipient_id IS NULL THEN
    RAISE EXCEPTION 'administrator_id and recipient_id are required' USING ERRCODE = '22023';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'FP reward amount must be a positive integer' USING ERRCODE = '22023';
  END IF;
  IF p_reason IS NULL OR length(trim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'FP reward reason must be at least 3 characters' USING ERRCODE = '22023';
  END IF;
  IF p_idempotency_key IS NULL OR length(trim(p_idempotency_key)) = 0 THEN
    RAISE EXCEPTION 'idempotency_key is required' USING ERRCODE = '22023';
  END IF;

  SELECT role INTO v_admin_role FROM public.profiles WHERE id = p_administrator_id;
  IF v_admin_role NOT IN ('admin', 'super_admin') THEN
    RAISE EXCEPTION 'Actor is not an authorized administrator' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('fp_wallet:' || p_recipient_id::text));

  SELECT * INTO v_existing FROM public.fp_ledger WHERE idempotency_key = p_idempotency_key;
  IF FOUND THEN
    RETURN v_existing;
  END IF;

  PERFORM public.ensure_fp_wallet(p_recipient_id);
  SELECT * INTO v_wallet FROM public.fp_wallets WHERE user_id = p_recipient_id FOR UPDATE;
  v_balance := coalesce(v_wallet.balance, 700) + p_amount;

  INSERT INTO public.fp_ledger (
    user_id, entry_type, delta, balance_after, reason, idempotency_key, actor_id, metadata
  ) VALUES (
    p_recipient_id,
    'admin_award',
    p_amount,
    v_balance,
    trim(p_reason),
    trim(p_idempotency_key),
    p_administrator_id,
    coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object(
      'administratorId', p_administrator_id,
      'administratorRole', v_admin_role,
      'recipientId', p_recipient_id,
      'awardedAt', timezone('utc', now())
    )
  )
  RETURNING * INTO v_row;

  UPDATE public.fp_wallets
  SET balance = v_balance, updated_at = now()
  WHERE user_id = p_recipient_id;

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.admin_award_fp(UUID, UUID, INTEGER, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_award_fp(UUID, UUID, INTEGER, TEXT, TEXT, JSONB) TO service_role;

-- ---------------------------------------------------------------------------
-- 4) Separate Admin Prize Contributions (0% platform fee, on-chain verified)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.competition_prize_contributions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  competition_id UUID NOT NULL REFERENCES public.competitions(id) ON DELETE CASCADE,
  administrator_id UUID NOT NULL REFERENCES public.profiles(id),
  admin_wallet_address TEXT NOT NULL CHECK (admin_wallet_address ~ '^0x[a-fA-F0-9]{40}$'),
  amount_usdc_base_units BIGINT NOT NULL CHECK (amount_usdc_base_units > 0),
  chain_id INTEGER NOT NULL DEFAULT 84532,
  tx_hash TEXT CHECK (tx_hash IS NULL OR tx_hash ~ '^0x[a-fA-F0-9]{64}$'),
  verification_status TEXT NOT NULL DEFAULT 'unfunded'
    CHECK (verification_status IN ('unfunded', 'simulated_test_only', 'verified_onchain')),
  verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT verified_onchain_requires_tx_hash_chk CHECK (
    verification_status <> 'verified_onchain' OR tx_hash IS NOT NULL
  )
);

ALTER TABLE public.competition_prize_contributions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "competition_prize_contributions_read_all" ON public.competition_prize_contributions;
CREATE POLICY "competition_prize_contributions_read_all" ON public.competition_prize_contributions
  FOR SELECT USING (true);

DROP POLICY IF EXISTS "competition_prize_contributions_service_write" ON public.competition_prize_contributions;
CREATE POLICY "competition_prize_contributions_service_write" ON public.competition_prize_contributions
  FOR ALL USING (auth.role() = 'service_role')
  WITH CHECK (auth.role() = 'service_role');

-- ---------------------------------------------------------------------------
-- 5) Updated FP Pricing Configuration Defaults (BTC calibrated ~200-250 FP)
-- ---------------------------------------------------------------------------
INSERT INTO public.app_config (key, value_json, description) VALUES
  ('fp_pricing_version', '"mcap_log_v2"'::jsonb, 'Versioned market-cap salary pricing formula (BTC ~200-250 FP)'),
  ('fp_pricing_min_fp', '10'::jsonb, 'Minimum character FP salary'),
  ('fp_pricing_max_fp', '250'::jsonb, 'Maximum character FP salary (calibrated for 700 FP budget)')
ON CONFLICT (key) DO NOTHING;

COMMIT;
