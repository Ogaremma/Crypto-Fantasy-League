-- Follow-up to 20241214: restore join_competition response semantics and
-- harden the stablecoin helper. 'financiallyConfirmed' means USDC payment was
-- verified on-chain; no such verification exists yet, so it is always false
-- (including for already-joined free entries).

BEGIN;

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
  v_captain_count INT := 0;
  v_total_fp BIGINT := 0;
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

  SELECT COALESCE((SELECT (value_json)::int FROM public.app_config WHERE key = 'squad_min_size'), 1) INTO v_min_size;
  SELECT COALESCE((SELECT (value_json)::int FROM public.app_config WHERE key = 'squad_max_size'), 20) INTO v_max_size;
  SELECT COALESCE((SELECT (value_json)::int FROM public.app_config WHERE key = 'squad_budget_fp'), 700) INTO v_budget_fp;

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

  SELECT COUNT(*), COUNT(*) FILTER (WHERE sc.is_captain = true), COALESCE(SUM(sc.fp_price_snapshot), 0)
  INTO v_coin_count, v_captain_count, v_total_fp
  FROM public.squad_coins sc
  WHERE sc.squad_id = v_draft.id;

  IF v_coin_count < v_min_size OR v_coin_count > v_max_size THEN
    RAISE EXCEPTION 'Draft squad size is invalid for competition entry' USING ERRCODE = '22023';
  END IF;
  IF v_captain_count <> 1 THEN
    RAISE EXCEPTION 'Draft squad must contain exactly one captain' USING ERRCODE = '22023';
  END IF;
  IF v_draft.captain_coin_id IS NULL THEN
    RAISE EXCEPTION 'Draft squad captain is missing' USING ERRCODE = '22023';
  END IF;
  IF v_total_fp > v_budget_fp THEN
    RAISE EXCEPTION 'Draft squad exceeds FP budget' USING ERRCODE = '22023';
  END IF;

  FOR v_coin IN
    SELECT sc.coin_id, sc.is_captain, sc.fp_price_snapshot, c.is_active, c.fp_price, c.is_test, c.symbol, c.name, c.coingecko_id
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
  END LOOP;

  INSERT INTO public.squads (user_id, competition_id, name, captain_coin_id, total_fp, is_snapshot)
  VALUES (
    v_user_id,
    p_competition_id,
    COALESCE(v_draft.name, 'Competition Squad'),
    v_draft.captain_coin_id,
    v_total_fp,
    true
  )
  RETURNING id INTO v_snapshot_id;

  INSERT INTO public.squad_coins (squad_id, coin_id, category, fp_price_snapshot, is_captain)
  SELECT v_snapshot_id, sc.coin_id, sc.category, sc.fp_price_snapshot, sc.is_captain
  FROM public.squad_coins sc
  WHERE sc.squad_id = v_draft.id;

  INSERT INTO public.entries (competition_id, user_id, squad_id, entry_stake, status)
  VALUES (p_competition_id, v_user_id, v_snapshot_id, v_comp.entry_fee, 'confirmed')
  RETURNING id INTO v_entry_id;

  UPDATE public.competitions
  SET current_participants = (
    SELECT COUNT(*)::int FROM public.entries e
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

REVOKE EXECUTE ON FUNCTION public.is_stablecoin_coin(text, text, text) FROM PUBLIC;

COMMIT;
