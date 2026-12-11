-- Five-tier team structure
--
-- Final team-selection rules, the same for every competition length:
--   * exactly 5 coins per team, and all 5 score (no substitutes)
--   * exactly one coin from each tier:
--       Tier 1 = game ranks 1-10,  Tier 2 = 11-20, Tier 3 = 21-40,
--       Tier 4 = 41-70,            Tier 5 = 71-100
--   * a fixed 500-point salary budget per team (no longer the user's FP wallet)
--   * one captain (2x) chosen from the 5
--
-- "Game rank" is a coin's position by market cap among coins that pass
-- catalogue screening (stablecoins and flagged assets removed). The app writes
-- tier, game rank and salary to `coins` from the live tier board
-- (backend/market-data/tier-sync.ts). Coins without a tier cannot be picked.
--
-- Salaries come from a replaceable salary model; the placeholder
-- `tier_rank_v1` spreads each tier's range by position within the tier:
--   Tier 1: 115-125, Tier 2: 105-115, Tier 3: 95-105, Tier 4: 85-95, Tier 5: 75-85
--
-- Entries snapshot each coin's tier and salary when the player joins, and
-- competitions record tiers with their locked prices, so rank changes during a
-- competition never invalidate a team that has already entered.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1) Tier columns
-- ---------------------------------------------------------------------------
ALTER TABLE public.coins ADD COLUMN IF NOT EXISTS tier SMALLINT;
ALTER TABLE public.coins ADD COLUMN IF NOT EXISTS game_rank INTEGER;
ALTER TABLE public.coins ADD COLUMN IF NOT EXISTS tier_assigned_at TIMESTAMPTZ;
ALTER TABLE public.coins DROP CONSTRAINT IF EXISTS coins_tier_chk;
ALTER TABLE public.coins ADD CONSTRAINT coins_tier_chk CHECK (tier IS NULL OR tier BETWEEN 1 AND 5);
ALTER TABLE public.coins DROP CONSTRAINT IF EXISTS coins_game_rank_chk;
ALTER TABLE public.coins ADD CONSTRAINT coins_game_rank_chk CHECK (game_rank IS NULL OR game_rank >= 1);
CREATE INDEX IF NOT EXISTS coins_tier_rank_idx ON public.coins (tier, game_rank) WHERE tier IS NOT NULL;

ALTER TABLE public.squad_coins ADD COLUMN IF NOT EXISTS tier SMALLINT;
ALTER TABLE public.squad_coins DROP CONSTRAINT IF EXISTS squad_coins_tier_chk;
ALTER TABLE public.squad_coins ADD CONSTRAINT squad_coins_tier_chk CHECK (tier IS NULL OR tier BETWEEN 1 AND 5);
-- One coin per tier in every squad (legacy rows without a tier are unaffected).
CREATE UNIQUE INDEX IF NOT EXISTS squad_coins_one_per_tier_idx
  ON public.squad_coins (squad_id, tier) WHERE tier IS NOT NULL;

ALTER TABLE public.competition_coin_prices ADD COLUMN IF NOT EXISTS tier SMALLINT;
ALTER TABLE public.competition_coin_prices ADD COLUMN IF NOT EXISTS game_rank INTEGER;

-- ---------------------------------------------------------------------------
-- 2) Configuration
-- ---------------------------------------------------------------------------
INSERT INTO public.app_config (key, value_json, description) VALUES
  ('squad_min_size', '5'::jsonb, 'Exactly 5 coins per team'),
  ('squad_max_size', '5'::jsonb, 'Exactly 5 coins per team'),
  ('squad_budget_fp', '500'::jsonb, 'Fixed salary budget per team (same for every player and competition)'),
  ('team_tier_count', '5'::jsonb, 'Teams pick exactly one coin from each tier'),
  ('fp_pricing_version', '"tier_rank_v1"'::jsonb, 'Salary model: placeholder spread by position within each tier'),
  ('fp_pricing_min_fp', '75'::jsonb, 'Lowest possible salary (bottom of Tier 5)'),
  ('fp_pricing_max_fp', '125'::jsonb, 'Highest possible salary (top of Tier 1)')
ON CONFLICT (key) DO UPDATE
  SET value_json = EXCLUDED.value_json,
      description = EXCLUDED.description,
      updated_at = now();

-- ---------------------------------------------------------------------------
-- 3) Shared team validation
--    Checks a proposed team against the current coin catalogue and returns its
--    total salary. Raises a readable error for the first rule it breaks.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.assert_five_tier_team(p_coin_ids UUID[], p_captain_coin_id UUID)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_budget INT := 500;
  v_count INT := coalesce(array_length(p_coin_ids, 1), 0);
  v_distinct INT;
  v_found INT;
  v_total INT := 0;
  v_coin RECORD;
  v_tiers SMALLINT[] := ARRAY[]::SMALLINT[];
  v_missing TEXT;
BEGIN
  SELECT coalesce((SELECT (value_json)::int FROM public.app_config WHERE key = 'squad_budget_fp'), 500) INTO v_budget;

  IF v_count <> 5 THEN
    RAISE EXCEPTION 'A team needs exactly 5 coins, one from each tier (got %)', v_count USING ERRCODE = '22023';
  END IF;
  SELECT count(DISTINCT c) INTO v_distinct FROM unnest(p_coin_ids) AS c;
  IF v_distinct <> v_count THEN
    RAISE EXCEPTION 'Duplicate coins are not allowed' USING ERRCODE = '22023';
  END IF;
  IF p_captain_coin_id IS NULL OR NOT (p_captain_coin_id = ANY(p_coin_ids)) THEN
    RAISE EXCEPTION 'Captain must be one of the selected coins' USING ERRCODE = '22023';
  END IF;

  SELECT count(*) INTO v_found FROM public.coins c WHERE c.id = ANY(p_coin_ids);
  IF v_found <> v_count THEN
    RAISE EXCEPTION 'One or more selected coins do not exist' USING ERRCODE = '22023';
  END IF;

  FOR v_coin IN
    SELECT c.id, c.symbol, c.name, c.coingecko_id, c.fp_price, c.tier, c.is_active, c.is_test
    FROM public.coins c
    WHERE c.id = ANY(p_coin_ids)
    FOR SHARE
  LOOP
    IF public.is_stablecoin_coin(v_coin.symbol, v_coin.name, v_coin.coingecko_id) THEN
      RAISE EXCEPTION 'Stablecoins are not allowed in fantasy squads' USING ERRCODE = '22023';
    END IF;
    IF v_coin.is_active IS NOT TRUE THEN
      RAISE EXCEPTION '% is not active for selection', v_coin.symbol USING ERRCODE = '22023';
    END IF;
    IF coalesce(v_coin.is_test, false) AND NOT public.draft_test_catalogue_enabled() THEN
      RAISE EXCEPTION 'Test catalogue coins are not allowed in this environment' USING ERRCODE = '22023';
    END IF;
    IF v_coin.tier IS NULL THEN
      RAISE EXCEPTION '% is no longer in the top 100 eligible coins, so it has no tier. Pick another coin.', v_coin.symbol
        USING ERRCODE = '22023';
    END IF;
    IF v_coin.fp_price IS NULL OR v_coin.fp_price <= 0 THEN
      RAISE EXCEPTION '% does not have an approved salary', v_coin.symbol USING ERRCODE = '22023';
    END IF;
    IF v_coin.tier = ANY(v_tiers) THEN
      RAISE EXCEPTION 'Only one coin per tier is allowed (Tier % has more than one). Coin tiers follow market rankings, so update your team.', v_coin.tier
        USING ERRCODE = '22023';
    END IF;
    v_tiers := v_tiers || v_coin.tier;
    v_total := v_total + v_coin.fp_price;
  END LOOP;

  SELECT string_agg(t::text, ', ' ORDER BY t) INTO v_missing
  FROM generate_series(1, 5) AS t
  WHERE NOT (t::smallint = ANY(v_tiers));
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'Your team needs one coin from each tier; missing Tier %', v_missing USING ERRCODE = '22023';
  END IF;

  IF v_total > v_budget THEN
    RAISE EXCEPTION 'Team exceeds the % point budget (% > %)', v_budget, v_total, v_budget USING ERRCODE = '22023';
  END IF;

  RETURN v_total;
END;
$$;

REVOKE ALL ON FUNCTION public.assert_five_tier_team(UUID[], UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.assert_five_tier_team(UUID[], UUID) TO service_role;

-- ---------------------------------------------------------------------------
-- 4) save_draft_squad: five coins, one per tier, fixed budget, no substitutes
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.save_draft_squad(UUID, TEXT, UUID, UUID[], UUID[]);
DROP FUNCTION IF EXISTS public.save_draft_squad(UUID, TEXT, UUID, UUID[]);

CREATE OR REPLACE FUNCTION public.save_draft_squad(
  p_squad_id UUID,
  p_name TEXT,
  p_captain_coin_id UUID,
  p_coin_ids UUID[]
)
RETURNS TABLE (
  squad_id UUID,
  user_id UUID,
  captain_coin_id UUID,
  total_fp INTEGER,
  coin_count INTEGER,
  saved_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_squad public.squads%ROWTYPE;
  v_existing_draft_id UUID;
  v_total_fp INTEGER;
  v_now TIMESTAMPTZ := now();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  v_total_fp := public.assert_five_tier_team(p_coin_ids, p_captain_coin_id);

  SELECT s.id INTO v_existing_draft_id
  FROM public.squads s
  WHERE s.user_id = v_user_id AND s.competition_id IS NULL AND s.is_snapshot = false
  ORDER BY s.updated_at DESC NULLS LAST, s.created_at ASC
  LIMIT 1
  FOR UPDATE;

  IF p_squad_id IS NOT NULL THEN
    SELECT * INTO v_squad FROM public.squads s WHERE s.id = p_squad_id FOR UPDATE;
    IF NOT FOUND OR v_squad.user_id <> v_user_id THEN
      RAISE EXCEPTION 'Squad not found' USING ERRCODE = 'P0002';
    END IF;
    IF v_squad.competition_id IS NOT NULL OR v_squad.is_snapshot THEN
      RAISE EXCEPTION 'Only draft squads can be saved by this endpoint' USING ERRCODE = '42501';
    END IF;
  ELSE
    IF v_existing_draft_id IS NOT NULL THEN
      SELECT * INTO v_squad FROM public.squads s WHERE s.id = v_existing_draft_id FOR UPDATE;
    ELSE
      INSERT INTO public.squads (user_id, competition_id, name, captain_coin_id, total_fp, is_snapshot)
      VALUES (v_user_id, NULL, nullif(trim(coalesce(p_name, '')), ''), NULL, 0, false)
      RETURNING * INTO v_squad;
    END IF;
  END IF;

  IF v_existing_draft_id IS NOT NULL AND v_squad.id <> v_existing_draft_id THEN
    RAISE EXCEPTION 'A draft squad already exists for this user; use the existing draft' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.squad_coins sc WHERE sc.squad_id = v_squad.id;
  INSERT INTO public.squad_coins (squad_id, coin_id, category, fp_price_snapshot, is_captain, role, tier)
  SELECT v_squad.id, c.id, c.category, c.fp_price, (c.id = p_captain_coin_id), 'starter', c.tier
  FROM public.coins c
  WHERE c.id = ANY(p_coin_ids);

  UPDATE public.squads
  SET name = coalesce(nullif(trim(coalesce(p_name, '')), ''), name),
      captain_coin_id = p_captain_coin_id,
      total_fp = v_total_fp,
      updated_at = v_now
  WHERE id = v_squad.id
  RETURNING * INTO v_squad;

  RETURN QUERY SELECT v_squad.id, v_squad.user_id, v_squad.captain_coin_id, v_squad.total_fp, 5, v_squad.updated_at;
END;
$$;

REVOKE ALL ON FUNCTION public.save_draft_squad(UUID, TEXT, UUID, UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_draft_squad(UUID, TEXT, UUID, UUID[]) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 5) Read RPCs include each coin's tier
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_draft_squad()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_squad public.squads%ROWTYPE;
  v_result JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO v_squad
  FROM public.squads s
  WHERE s.user_id = v_uid AND s.competition_id IS NULL AND s.is_snapshot = false
  ORDER BY s.updated_at DESC NULLS LAST, s.created_at DESC
  LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT jsonb_build_object(
    'id', v_squad.id,
    'userId', v_squad.user_id,
    'competitionId', v_squad.competition_id,
    'name', v_squad.name,
    'captainCoinId', v_squad.captain_coin_id,
    'totalFP', v_squad.total_fp,
    'isSnapshot', v_squad.is_snapshot,
    'createdAt', v_squad.created_at,
    'updatedAt', v_squad.updated_at,
    'coins', coalesce((
      SELECT jsonb_agg(
        jsonb_build_object(
          'coinId', sc.coin_id,
          'category', sc.category,
          'tier', sc.tier,
          'fpPriceSnapshot', sc.fp_price_snapshot,
          'isCaptain', sc.is_captain,
          'role', sc.role
        ) ORDER BY sc.tier NULLS LAST, sc.fp_price_snapshot DESC, sc.coin_id
      )
      FROM public.squad_coins sc
      WHERE sc.squad_id = v_squad.id
    ), '[]'::jsonb)
  ) INTO v_result;
  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_draft_squad() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_draft_squad() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_my_competition_entry(p_competition_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_entry public.entries%ROWTYPE;
  v_squad public.squads%ROWTYPE;
  v_result JSONB;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_entry
  FROM public.entries
  WHERE competition_id = p_competition_id AND user_id = v_user_id
  LIMIT 1;

  IF NOT FOUND THEN RETURN NULL; END IF;

  SELECT * INTO v_squad FROM public.squads WHERE id = v_entry.squad_id;

  SELECT jsonb_build_object(
    'entryId', v_entry.id,
    'competitionId', v_entry.competition_id,
    'userId', v_entry.user_id,
    'squadId', v_entry.squad_id,
    'status', v_entry.status,
    'entryStake', v_entry.entry_stake::text,
    'createdAt', v_entry.created_at,
    'squad', CASE WHEN v_squad.id IS NULL THEN NULL ELSE jsonb_build_object(
      'id', v_squad.id,
      'name', v_squad.name,
      'captainCoinId', v_squad.captain_coin_id,
      'totalFp', v_squad.total_fp,
      'isSnapshot', v_squad.is_snapshot,
      'coins', coalesce((
        SELECT jsonb_agg(jsonb_build_object(
          'coinId', sc.coin_id,
          'symbol', c.symbol,
          'name', c.name,
          'category', sc.category,
          'tier', sc.tier,
          'fpPriceSnapshot', sc.fp_price_snapshot,
          'isCaptain', sc.is_captain,
          'role', sc.role
        ) ORDER BY sc.tier NULLS LAST, c.symbol ASC)
        FROM public.squad_coins sc
        JOIN public.coins c ON c.id = sc.coin_id
        WHERE sc.squad_id = v_squad.id
      ), '[]'::jsonb)
    ) END
  ) INTO v_result;

  RETURN v_result;
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_competition_entry(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_competition_entry(UUID) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6) join_competition: re-check the draft against current tiers and salaries,
--    then snapshot each coin's tier and salary into the entry squad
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
  v_coin_ids UUID[];
  v_total_fp INT;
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

  IF (SELECT count(*) FROM public.squad_coins sc WHERE sc.squad_id = v_draft.id AND sc.is_captain) <> 1
     OR NOT EXISTS (
       SELECT 1 FROM public.squad_coins sc
       WHERE sc.squad_id = v_draft.id AND sc.is_captain AND sc.coin_id = v_draft.captain_coin_id
     ) THEN
    RAISE EXCEPTION 'Draft squad captain is missing or inconsistent' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.squad_coins sc WHERE sc.squad_id = v_draft.id AND sc.role <> 'starter') THEN
    RAISE EXCEPTION 'Your saved squad uses the old format with substitutes. Rebuild it with one coin from each tier.'
      USING ERRCODE = '22023';
  END IF;

  SELECT array_agg(sc.coin_id) INTO v_coin_ids
  FROM public.squad_coins sc
  WHERE sc.squad_id = v_draft.id;

  -- Uses current tiers and salaries; a ranking change since saving surfaces here.
  v_total_fp := public.assert_five_tier_team(v_coin_ids, v_draft.captain_coin_id);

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

  INSERT INTO public.squad_coins (squad_id, coin_id, category, fp_price_snapshot, is_captain, role, tier)
  SELECT v_snapshot_id, sc.coin_id, c.category, c.fp_price, sc.is_captain, 'starter', c.tier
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

  RETURN jsonb_build_object(
    'entryId', v_entry_id,
    'squadId', v_snapshot_id,
    'status', 'confirmed',
    'alreadyJoined', false,
    'paymentRequired', false,
    'financiallyConfirmed', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.join_competition(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.join_competition(UUID) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 7) Competition price lock records each tiered coin's tier and game rank
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.lock_competition_coin_prices(p_competition_id uuid)
RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_count integer := 0;
  v_now timestamptz := now();
  v_version text;
BEGIN
  IF coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Not authorized';
  END IF;
  IF p_competition_id IS NULL THEN RAISE EXCEPTION 'competition_id is required'; END IF;

  SELECT fp_pricing_version INTO v_version FROM public.competitions WHERE id = p_competition_id;
  v_version := coalesce(v_version, 'tier_rank_v1');

  INSERT INTO public.competition_coin_prices (competition_id, coin_id, fp_price, fp_pricing_version, market_cap_usd, source, locked_at, metadata, tier, game_rank)
  SELECT p_competition_id, c.id, c.fp_price, coalesce(c.fp_pricing_version, v_version), c.market_cap_usd, 'catalogue_lock', v_now,
    jsonb_build_object('provider', c.price_provider, 'providerAssetId', coalesce(c.price_provider_id, c.coingecko_id), 'lockedAt', v_now,
                       'tier', c.tier, 'gameRank', c.game_rank),
    c.tier, c.game_rank
  FROM public.coins c
  WHERE c.is_active = true AND c.fp_price IS NOT NULL AND c.tier IS NOT NULL
  ON CONFLICT (competition_id, coin_id) DO NOTHING;

  GET DIAGNOSTICS v_count = row_count;

  UPDATE public.competitions
  SET fp_pricing_version = coalesce(fp_pricing_version, v_version),
      fp_prices_locked_at = coalesce(fp_prices_locked_at, v_now),
      updated_at = v_now
  WHERE id = p_competition_id;

  RETURN v_count;
END;
$$;
REVOKE ALL ON FUNCTION public.lock_competition_coin_prices(uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lock_competition_coin_prices(uuid) TO service_role;

COMMIT;
