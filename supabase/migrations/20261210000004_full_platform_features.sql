-- Pending staging/production migration: requires explicit approval before applying to production.
-- Safe for LOCAL Supabase staging verification only.
--
-- Adds:
-- 1. Escrow linking (`escrow_competition_id`), flexible USDC stake bounds (`min_entry_stake`,
--    `max_entry_stake`), verified `admin_prize_pool`, and `squad_persistence` on `competitions`.
-- 2. User squad persistence preference (`keep_squad_between_competitions`) on `profiles`.
-- 3. `competition_admin_contributions` table for verified Base Sepolia (84532) admin prize funding.
-- 4. `notifications` table with strict user-scoped RLS.
-- 5. `leave_competition(UUID)` RPC for pre-deadline withdrawal from open free competitions.
-- 6. Updated `join_competition(UUID)` supporting user/competition squad persistence choice & notifications
--    (paid USDC entry gate remains safely blocked until approved).
-- 7. Updated `lock_competition_coin_prices(UUID)` defaulting to `mcap_log_v2`.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1) Competitions: escrow link, flexible USDC stakes, admin prize pool, squad persistence
-- ---------------------------------------------------------------------------
ALTER TABLE public.competitions
  ADD COLUMN IF NOT EXISTS escrow_competition_id BIGINT CHECK (escrow_competition_id IS NULL OR escrow_competition_id > 0),
  ADD COLUMN IF NOT EXISTS min_entry_stake NUMERIC(12, 6) NOT NULL DEFAULT 0 CHECK (min_entry_stake >= 0),
  ADD COLUMN IF NOT EXISTS max_entry_stake NUMERIC(12, 6) NOT NULL DEFAULT 0 CHECK (max_entry_stake >= 0),
  ADD COLUMN IF NOT EXISTS admin_prize_pool NUMERIC(12, 6) NOT NULL DEFAULT 0 CHECK (admin_prize_pool >= 0),
  ADD COLUMN IF NOT EXISTS squad_persistence TEXT NOT NULL DEFAULT 'persist' CHECK (squad_persistence IN ('persist', 'reset'));

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'competitions_stake_bounds_valid'
  ) THEN
    ALTER TABLE public.competitions
      ADD CONSTRAINT competitions_stake_bounds_valid CHECK (max_entry_stake >= min_entry_stake);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS idx_competitions_escrow_comp_id_unique
  ON public.competitions (escrow_competition_id)
  WHERE escrow_competition_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 2) Profiles: user preference for persisting draft squad between competitions
-- ---------------------------------------------------------------------------
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS keep_squad_between_competitions BOOLEAN NOT NULL DEFAULT TRUE;

-- ---------------------------------------------------------------------------
-- 3) Verified On-Chain Admin Prize-Pool Contributions (Base Sepolia 84532 ONLY)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.competition_admin_contributions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  competition_id UUID NOT NULL REFERENCES public.competitions(id) ON DELETE RESTRICT,
  escrow_competition_id BIGINT CHECK (escrow_competition_id IS NULL OR escrow_competition_id > 0),
  admin_user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  admin_wallet_address TEXT NOT NULL CHECK (admin_wallet_address ~ '^0x[a-fA-F0-9]{40}$'),
  contract_address TEXT NOT NULL CHECK (contract_address ~ '^0x[a-fA-F0-9]{40}$'),
  chain_id INTEGER NOT NULL DEFAULT 84532 CHECK (chain_id = 84532),
  tx_hash TEXT NOT NULL CHECK (tx_hash ~ '^0x[a-fA-F0-9]{64}$'),
  log_index INTEGER NOT NULL CHECK (log_index >= 0),
  block_number BIGINT NOT NULL CHECK (block_number > 0),
  confirmations INTEGER NOT NULL CHECK (confirmations >= 12),
  amount_base_units BIGINT NOT NULL CHECK (amount_base_units > 0),
  verification_status TEXT NOT NULL DEFAULT 'verified_onchain' CHECK (
    verification_status IN ('verified_onchain', 'refunded_onchain')
  ),
  journal_entry_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  refunded_at TIMESTAMPTZ,
  refund_tx_hash TEXT CHECK (refund_tx_hash IS NULL OR refund_tx_hash ~ '^0x[a-fA-F0-9]{64}$'),
  UNIQUE (chain_id, tx_hash, log_index)
);

CREATE INDEX IF NOT EXISTS idx_comp_admin_contrib_comp
  ON public.competition_admin_contributions (competition_id, created_at DESC);

ALTER TABLE public.competition_admin_contributions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "comp_admin_contrib_public_read" ON public.competition_admin_contributions;
CREATE POLICY "comp_admin_contrib_public_read" ON public.competition_admin_contributions
  FOR SELECT USING (verification_status IN ('verified_onchain', 'refunded_onchain'));

DROP POLICY IF EXISTS "comp_admin_contrib_service_all" ON public.competition_admin_contributions;
CREATE POLICY "comp_admin_contrib_service_all" ON public.competition_admin_contributions
  FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');

-- ---------------------------------------------------------------------------
-- 4) User Notifications (RLS-scoped to owner; service_role inserts)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  category TEXT NOT NULL DEFAULT 'system' CHECK (
    category IN ('competition', 'squad', 'wallet', 'system', 'admin')
  ),
  title TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 160),
  body TEXT NOT NULL CHECK (char_length(trim(body)) BETWEEN 1 AND 1000),
  action_url TEXT CHECK (action_url IS NULL OR left(action_url, 1) = '/'),
  read_at TIMESTAMPTZ,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_notifications_user_created
  ON public.notifications (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_notifications_user_unread
  ON public.notifications (user_id)
  WHERE read_at IS NULL;

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "notifications_owner_select" ON public.notifications;
CREATE POLICY "notifications_owner_select" ON public.notifications
  FOR SELECT USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "notifications_owner_mark_read" ON public.notifications;
CREATE POLICY "notifications_owner_mark_read" ON public.notifications
  FOR UPDATE USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "notifications_service_all" ON public.notifications;
CREATE POLICY "notifications_service_all" ON public.notifications
  FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');

CREATE OR REPLACE FUNCTION public.prevent_notification_content_edit()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF auth.role() IS DISTINCT FROM 'service_role' AND auth.role() IS NOT NULL THEN
    IF NEW.user_id IS DISTINCT FROM OLD.user_id
       OR NEW.category IS DISTINCT FROM OLD.category
       OR NEW.title IS DISTINCT FROM OLD.title
       OR NEW.body IS DISTINCT FROM OLD.body
       OR NEW.action_url IS DISTINCT FROM OLD.action_url
       OR NEW.metadata IS DISTINCT FROM OLD.metadata THEN
      RAISE EXCEPTION 'Only notification read state may be updated by users' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_notification_content_edit ON public.notifications;
CREATE TRIGGER trg_prevent_notification_content_edit
  BEFORE UPDATE ON public.notifications
  FOR EACH ROW EXECUTE FUNCTION public.prevent_notification_content_edit();

-- ---------------------------------------------------------------------------
-- 5) Pre-Deadline Leave Competition RPC (free entries only while registration is open)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.leave_competition(p_competition_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_comp public.competitions%ROWTYPE;
  v_entry public.entries%ROWTYPE;
  v_now TIMESTAMPTZ := timezone('utc', now());
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(v_user_id::text || ':' || p_competition_id::text));

  SELECT * INTO v_comp
  FROM public.competitions
  WHERE id = p_competition_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Competition not found' USING ERRCODE = 'P0002';
  END IF;

  IF v_comp.status <> 'registration_open' OR v_now > v_comp.registration_closes_at THEN
    RAISE EXCEPTION 'Cannot leave after registration closes or locks' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_entry
  FROM public.entries
  WHERE competition_id = p_competition_id AND user_id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'You are not entered in this competition' USING ERRCODE = 'P0002';
  END IF;

  IF coalesce(v_entry.entry_stake, 0) > 0 OR v_entry.tx_hash IS NOT NULL THEN
    RAISE EXCEPTION 'On-chain paid entries cannot be withdrawn directly; refunds apply only on competition cancellation'
      USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.entries WHERE id = v_entry.id;

  UPDATE public.competitions
  SET current_participants = (
    SELECT count(*)::int FROM public.entries e
    WHERE e.competition_id = p_competition_id AND e.status IN ('pending', 'confirmed')
  )
  WHERE id = p_competition_id;

  INSERT INTO public.notifications (user_id, category, title, body, action_url, metadata)
  VALUES (
    v_user_id,
    'competition',
    'Left competition',
    format('You withdrew from %s before registration closed.', v_comp.name),
    format('/competitions/%s', p_competition_id),
    jsonb_build_object('competitionId', p_competition_id)
  );

  RETURN jsonb_build_object(
    'left', true,
    'competitionId', p_competition_id,
    'entryId', v_entry.id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.leave_competition(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.leave_competition(UUID) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6) Updated join_competition: respects squad persistence choice & emits notification
--    (Paid USDC entry block remains strictly enforced until approved.)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.join_competition(p_competition_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_comp public.competitions%ROWTYPE;
  v_existing_entry public.entries%ROWTYPE;
  v_draft public.squads%ROWTYPE;
  v_snapshot_id UUID;
  v_entry_id UUID;
  v_min_size INT := 1;
  v_max_size INT := 20;
  v_budget_fp INT := 700;
  v_coin_count INT := 0;
  v_starter_count INT := 0;
  v_captain_count INT := 0;
  v_total_fp BIGINT := 0;
  v_keep_squad BOOLEAN := TRUE;
  v_draft_reset BOOLEAN := FALSE;
  v_now TIMESTAMPTZ := timezone('utc', now());
  v_coin RECORD;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(v_user_id::text || ':' || p_competition_id::text));

  SELECT * INTO v_comp
  FROM public.competitions
  WHERE id = p_competition_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Competition not found' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO v_existing_entry
  FROM public.entries
  WHERE competition_id = p_competition_id AND user_id = v_user_id
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'entryId', v_existing_entry.id,
      'squadId', v_existing_entry.squad_id,
      'status', v_existing_entry.status,
      'alreadyJoined', true,
      'paymentRequired', (v_comp.entry_fee > 0),
      'financiallyConfirmed', false
    );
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
  IF v_comp.entry_fee > 0 THEN
    RAISE EXCEPTION 'Paid USDC entry is disabled until payment verification is implemented' USING ERRCODE = '22023';
  END IF;

  SELECT coalesce((SELECT (value_json)::int FROM public.app_config WHERE key = 'squad_min_size'), 1) INTO v_min_size;
  SELECT LEAST(20, coalesce((SELECT (value_json)::int FROM public.app_config WHERE key = 'squad_max_size'), 20)) INTO v_max_size;
  SELECT coalesce((SELECT (value_json)::int FROM public.app_config WHERE key = 'squad_budget_fp'), 700) INTO v_budget_fp;

  PERFORM public.ensure_fp_wallet(v_user_id);
  SELECT coalesce(balance, v_budget_fp) INTO v_budget_fp
  FROM public.fp_wallets
  WHERE user_id = v_user_id;

  SELECT coalesce(keep_squad_between_competitions, TRUE) INTO v_keep_squad
  FROM public.profiles
  WHERE id = v_user_id;

  SELECT * INTO v_draft
  FROM public.squads
  WHERE user_id = v_user_id
    AND competition_id IS NULL
    AND is_snapshot = false
  ORDER BY updated_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'A saved draft squad is required before joining' USING ERRCODE = '22023';
  END IF;

  SELECT
    count(*),
    count(*) FILTER (WHERE sc.role = 'starter'),
    count(*) FILTER (WHERE sc.is_captain = true)
  INTO v_coin_count, v_starter_count, v_captain_count
  FROM public.squad_coins sc
  WHERE sc.squad_id = v_draft.id;

  IF v_coin_count < v_min_size OR v_coin_count > v_max_size THEN
    RAISE EXCEPTION 'Draft squad size is invalid for competition entry' USING ERRCODE = '22023';
  END IF;
  IF v_starter_count < 1 THEN
    RAISE EXCEPTION 'Draft squad must contain at least one starting character' USING ERRCODE = '22023';
  END IF;
  IF v_captain_count <> 1 THEN
    RAISE EXCEPTION 'Draft squad must contain exactly one captain' USING ERRCODE = '22023';
  END IF;
  IF v_draft.captain_coin_id IS NULL THEN
    RAISE EXCEPTION 'Draft squad captain is missing' USING ERRCODE = '22023';
  END IF;

  FOR v_coin IN
    SELECT sc.coin_id, sc.is_captain, sc.role, sc.fp_price_snapshot, c.is_active, c.fp_price, c.is_test, c.symbol, c.name, c.coingecko_id
    FROM public.squad_coins sc
    JOIN public.coins c ON c.id = sc.coin_id
    WHERE sc.squad_id = v_draft.id
  LOOP
    IF v_coin.is_active IS NOT TRUE OR v_coin.fp_price IS NULL OR v_coin.fp_price <= 0 THEN
      RAISE EXCEPTION 'Draft squad contains an inactive or unpriced coin' USING ERRCODE = '22023';
    END IF;
    IF public.is_stablecoin_coin(v_coin.symbol, v_coin.name, v_coin.coingecko_id) THEN
      RAISE EXCEPTION 'Stablecoins are not allowed in fantasy squads' USING ERRCODE = '22023';
    END IF;
    IF v_coin.is_test = true AND NOT public.draft_test_catalogue_enabled() THEN
      RAISE EXCEPTION 'Draft squad contains a test coin that is not allowed' USING ERRCODE = '22023';
    END IF;
    IF v_coin.is_captain = true AND v_coin.coin_id <> v_draft.captain_coin_id THEN
      RAISE EXCEPTION 'Draft squad captain is inconsistent' USING ERRCODE = '22023';
    END IF;
    IF v_coin.is_captain = true AND v_coin.role <> 'starter' THEN
      RAISE EXCEPTION 'Draft squad captain must be a starting character' USING ERRCODE = '22023';
    END IF;
    v_total_fp := v_total_fp + v_coin.fp_price;
  END LOOP;

  IF v_total_fp > v_budget_fp THEN
    RAISE EXCEPTION 'Draft squad exceeds available FP budget (% > %); adjust your squad before entering', v_total_fp, v_budget_fp
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.squads (user_id, competition_id, name, captain_coin_id, total_fp, is_snapshot)
  VALUES (
    v_user_id,
    p_competition_id,
    coalesce(v_draft.name, 'Competition Squad'),
    v_draft.captain_coin_id,
    v_total_fp,
    true
  )
  RETURNING id INTO v_snapshot_id;

  INSERT INTO public.squad_coins (squad_id, coin_id, category, fp_price_snapshot, is_captain, role)
  SELECT v_snapshot_id, sc.coin_id, sc.category, c.fp_price, sc.is_captain, sc.role
  FROM public.squad_coins sc
  JOIN public.coins c ON c.id = sc.coin_id
  WHERE sc.squad_id = v_draft.id;

  INSERT INTO public.entries (competition_id, user_id, squad_id, entry_stake, status)
  VALUES (p_competition_id, v_user_id, v_snapshot_id, v_comp.entry_fee, 'confirmed')
  RETURNING id INTO v_entry_id;

  UPDATE public.competitions
  SET current_participants = (
    SELECT count(*)::int FROM public.entries e
    WHERE e.competition_id = p_competition_id AND e.status IN ('pending', 'confirmed')
  )
  WHERE id = p_competition_id;

  -- Respect user/competition squad persistence choice after locking immutable entry snapshot
  IF v_keep_squad IS FALSE OR v_comp.squad_persistence = 'reset' THEN
    DELETE FROM public.squad_coins WHERE squad_id = v_draft.id;
    UPDATE public.squads
    SET captain_coin_id = NULL, total_fp = 0, updated_at = v_now
    WHERE id = v_draft.id;
    v_draft_reset := TRUE;
  END IF;

  INSERT INTO public.notifications (user_id, category, title, body, action_url, metadata)
  VALUES (
    v_user_id,
    'competition',
    format('Entered %s', v_comp.name),
    format('Your %s FP squad snapshot is locked for %s.', v_total_fp, v_comp.name),
    format('/competitions/%s', p_competition_id),
    jsonb_build_object('competitionId', p_competition_id, 'entryId', v_entry_id, 'squadId', v_snapshot_id)
  );

  RETURN jsonb_build_object(
    'entryId', v_entry_id,
    'squadId', v_snapshot_id,
    'status', 'confirmed',
    'alreadyJoined', false,
    'paymentRequired', false,
    'financiallyConfirmed', false,
    'draftReset', v_draft_reset
  );
END;
$$;

REVOKE ALL ON FUNCTION public.join_competition(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_competition(UUID) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7) Align lock_competition_coin_prices default pricing version with mcap_log_v2
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lock_competition_coin_prices(p_competition_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_count INTEGER := 0;
  v_now TIMESTAMPTZ := now();
  v_version TEXT;
BEGIN
  IF coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF p_competition_id IS NULL THEN
    RAISE EXCEPTION 'competition_id is required';
  END IF;

  SELECT fp_pricing_version INTO v_version FROM public.competitions WHERE id = p_competition_id;
  v_version := coalesce(v_version, 'mcap_log_v2');

  INSERT INTO public.competition_coin_prices (competition_id, coin_id, fp_price, fp_pricing_version, market_cap_usd, source, locked_at, metadata)
  SELECT p_competition_id, c.id, c.fp_price, coalesce(c.fp_pricing_version, v_version), c.market_cap_usd, 'catalogue_lock', v_now,
    jsonb_build_object('provider', c.price_provider, 'providerAssetId', coalesce(c.price_provider_id, c.coingecko_id), 'lockedAt', v_now)
  FROM public.coins c
  WHERE c.is_active = TRUE AND c.fp_price IS NOT NULL
  ON CONFLICT (competition_id, coin_id) DO NOTHING;

  GET DIAGNOSTICS v_count = ROW_COUNT;

  UPDATE public.competitions
  SET fp_pricing_version = coalesce(fp_pricing_version, v_version),
      fp_prices_locked_at = coalesce(fp_prices_locked_at, v_now),
      updated_at = v_now
  WHERE id = p_competition_id;

  RETURN v_count;
END;
$$;

REVOKE ALL ON FUNCTION public.lock_competition_coin_prices(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lock_competition_coin_prices(UUID) TO service_role;

COMMIT;
