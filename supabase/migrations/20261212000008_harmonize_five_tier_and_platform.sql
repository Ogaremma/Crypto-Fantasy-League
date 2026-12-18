-- Pending staging/production migration: requires explicit approval before applying.
-- Harmonizes PR #14 (five-tier team structure + FP wallet retirement) with the
-- pending platform & Base Sepolia escrow migrations (20261209000002..20261212000007).
--
-- Specifically:
-- 1. Drops the legacy `coins_symbol_category_key` unique constraint (`coingecko_id`
--    remains unique) so top-100 CoinGecko symbol collisions/rebrands never break
--    bulk `tier-sync` upserts.
-- 2. Harmonizes `public.join_competition(UUID)` to combine:
--      - PR #14 five-tier team validation (`assert_five_tier_team`, 5 coins,
--        one per tier, 500-point budget, no substitutes, tier & salary snapshots)
--      - Platform squad persistence preference (`keep_squad_between_competitions`,
--        `competitions.squad_persistence`, `draftReset` return flag)
--      - Competition entry notification insert (`public.notifications`)
--      - Strict paid-USDC entry block (`entry_fee > 0` rejected until approved)
-- 3. Ensures `public.lock_competition_coin_prices(UUID)` records `tier`, `game_rank`,
--    and defaults to `tier_rank_v1`.
-- 4. Hardens `SET search_path = public` on trigger functions from earlier pending migrations.
-- 5. Adds read-path indexes for dashboard, entries, and tier-sync freshness checks.
--
-- SECURITY: Contains NO local Anvil chain_id or confirmation widening. Base Sepolia (84532)
-- and 12-confirmation invariants remain strictly enforced.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1) Remove legacy (symbol, category) unique constraint on coins
--    (`coingecko_id` is the canonical unique identifier for synced assets)
-- ---------------------------------------------------------------------------
ALTER TABLE public.coins DROP CONSTRAINT IF EXISTS coins_symbol_category_key;

-- ---------------------------------------------------------------------------
-- 2) Performance indexes for dashboard, entries, and tier freshness checks
-- ---------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_coins_tier_assigned_at
  ON public.coins (tier_assigned_at DESC)
  WHERE tier IS NOT NULL AND is_test = false;

CREATE INDEX IF NOT EXISTS idx_entries_user_created
  ON public.entries (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_competition_scores_user_scored
  ON public.competition_scores (user_id, scored_at DESC);

-- ---------------------------------------------------------------------------
-- 3) Harden search_path on pending trigger functions
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'prevent_notification_content_edit'
  ) THEN
    ALTER FUNCTION public.prevent_notification_content_edit() SET search_path = public;
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'touch_chain_tx_intents_updated_at'
  ) THEN
    ALTER FUNCTION public.touch_chain_tx_intents_updated_at() SET search_path = public;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4) Harmonized join_competition(UUID):
--    Five-tier validation + tier/salary snapshots + squad persistence + notification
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
  v_keep_squad BOOLEAN := TRUE;
  v_draft_reset BOOLEAN := FALSE;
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
      'financiallyConfirmed', false,
      'draftReset', false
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

  -- Re-checks the 5-tier rules against current tiers & salaries (500-point fixed budget).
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

  -- Respect user/competition squad persistence choice after locking immutable entry snapshot.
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
    format('Your 5-tier team (%s / 500 pts) is locked for %s.', v_total_fp, v_comp.name),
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
-- 5) Re-assert five-tier lock_competition_coin_prices(UUID)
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

-- Replace approval batches atomically: a failed insert must never revoke the
-- last valid approval batch. Lock the competition to serialize concurrent admins.
CREATE OR REPLACE FUNCTION public.replace_competition_winner_approvals(
  p_competition_id UUID, p_batch_id UUID, p_approved_by UUID, p_note TEXT, p_winners JSONB
) RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_comp public.competitions%ROWTYPE;
BEGIN
  IF coalesce(auth.role(),current_setting('request.jwt.claim.role',true),'') <> 'service_role'
     AND auth.role() IS NOT NULL THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE='42501'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.profiles WHERE id=p_approved_by AND status='active' AND role IN ('admin','super_admin')) THEN
    RAISE EXCEPTION 'Active administrator required' USING ERRCODE='42501';
  END IF;
  SELECT * INTO v_comp FROM public.competitions WHERE id=p_competition_id FOR UPDATE;
  IF NOT FOUND OR v_comp.status <> 'completed' OR v_comp.winner_selection_mode <> 'admin_selected' THEN
    RAISE EXCEPTION 'Completed admin-selected competition required' USING ERRCODE='22023';
  END IF;
  IF p_batch_id IS NULL OR jsonb_typeof(p_winners) IS DISTINCT FROM 'array' OR jsonb_array_length(p_winners)=0 THEN
    RAISE EXCEPTION 'Nonempty approval batch required' USING ERRCODE='22023';
  END IF;
  UPDATE public.competition_winner_approvals SET status='revoked',revoked_at=now()
    WHERE competition_id=p_competition_id AND status='approved';
  INSERT INTO public.competition_winner_approvals(competition_id,approval_batch_id,user_id,winner_address,rank,amount_base_units,status,approved_by,approval_note)
    SELECT p_competition_id,p_batch_id,(w->>'userId')::uuid,lower(w->>'walletAddress'),ordinality::int,
      (w->>'amountBaseUnits')::bigint,'approved',p_approved_by,left(p_note,500)
    FROM jsonb_array_elements(p_winners) WITH ORDINALITY AS selected(w,ordinality);
END $$;
REVOKE ALL ON FUNCTION public.replace_competition_winner_approvals(UUID,UUID,UUID,TEXT,JSONB) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.replace_competition_winner_approvals(UUID,UUID,UUID,TEXT,JSONB) TO service_role;

-- Retain audit history while actually removing default write/TRUNCATE grants.
REVOKE ALL ON public.fp_wallets, public.fp_ledger FROM PUBLIC,anon,authenticated,service_role;
GRANT SELECT ON public.fp_wallets, public.fp_ledger TO authenticated,service_role;

COMMIT;
