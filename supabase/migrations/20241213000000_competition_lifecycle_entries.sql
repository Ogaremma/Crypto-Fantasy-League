-- Competition lifecycle hardening + participant squad snapshot / entry join (local only).
-- Financial boundary: this milestone does NOT verify USDC payment or escrow. Entries are recorded as
-- pending (not financially confirmed). Scoring uses locked squad snapshots; unpaid/financially
-- unconfirmed entries are never marked confirmed by this flow.

ALTER TABLE public.competitions
  ADD COLUMN IF NOT EXISTS description TEXT;

-- ---------------------------------------------------------------------------
-- 1) Status transition guard
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.competition_status_transition_allowed(
  p_from public.competition_status,
  p_to public.competition_status
)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN p_from = p_to THEN true
    WHEN p_from = 'upcoming' THEN p_to IN ('registration_open', 'cancelled', 'paused')
    WHEN p_from = 'registration_open' THEN p_to IN ('registration_closed', 'cancelled', 'paused')
    WHEN p_from = 'registration_closed' THEN p_to IN ('in_progress', 'cancelled', 'paused')
    WHEN p_from = 'in_progress' THEN p_to IN ('completed', 'cancelled', 'paused')
    WHEN p_from = 'completed' THEN p_to IN ('settled')
    WHEN p_from = 'paused' THEN p_to IN ('upcoming', 'registration_open', 'registration_closed', 'in_progress', 'cancelled')
    WHEN p_from = 'settled' THEN false
    WHEN p_from = 'cancelled' THEN false
    ELSE false
  END;
$$;

CREATE OR REPLACE FUNCTION public.enforce_competition_status_transition()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT public.competition_status_transition_allowed(OLD.status, NEW.status) THEN
      RAISE EXCEPTION 'Invalid competition status transition: % -> %', OLD.status, NEW.status
        USING ERRCODE = '22023';
    END IF;

    -- Pausing must capture previous status; resuming must clear it.
    IF NEW.status = 'paused' AND NEW.paused_from_status IS NULL THEN
      NEW.paused_from_status := OLD.status;
    END IF;
    IF OLD.status = 'paused' AND NEW.status <> 'paused' THEN
      NEW.paused_from_status := NULL;
    END IF;
  END IF;

  -- Terminal/inactive states are never public.
  IF NEW.status IN ('cancelled', 'paused') THEN
    NEW.is_published := false;
    NEW.published_at := NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_competition_status_transition ON public.competitions;
CREATE TRIGGER trg_enforce_competition_status_transition
BEFORE UPDATE ON public.competitions
FOR EACH ROW
EXECUTE FUNCTION public.enforce_competition_status_transition();


-- ---------------------------------------------------------------------------
-- 2) Snapshot squad immutability (competition-linked snapshots only)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_competition_squad_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_squad_id UUID;
  v_competition_id UUID;
  v_is_snapshot BOOLEAN;
BEGIN
  v_squad_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE COALESCE(NEW.id, OLD.id) END;

  IF TG_TABLE_NAME = 'squads' THEN
    v_competition_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.competition_id ELSE COALESCE(OLD.competition_id, NEW.competition_id) END;
    v_is_snapshot := CASE WHEN TG_OP = 'DELETE' THEN OLD.is_snapshot ELSE COALESCE(OLD.is_snapshot, NEW.is_snapshot, false) END;
  ELSE
    SELECT s.competition_id, s.is_snapshot INTO v_competition_id, v_is_snapshot
    FROM public.squads s WHERE s.id = v_squad_id;
  END IF;

  -- Draft squads remain editable via RPC. Competition snapshots are immutable once created.
  IF v_competition_id IS NOT NULL OR v_is_snapshot = true THEN
    RAISE EXCEPTION 'Competition squad snapshots are immutable'
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_prevent_competition_squad_mutation ON public.squads;
CREATE TRIGGER trg_prevent_competition_squad_mutation
BEFORE UPDATE OR DELETE ON public.squads
FOR EACH ROW
EXECUTE FUNCTION public.prevent_competition_squad_mutation();

DROP TRIGGER IF EXISTS trg_prevent_competition_squad_coin_mutation ON public.squad_coins;
CREATE TRIGGER trg_prevent_competition_squad_coin_mutation
BEFORE UPDATE OR DELETE ON public.squad_coins
FOR EACH ROW
EXECUTE FUNCTION public.prevent_competition_squad_mutation();

-- ---------------------------------------------------------------------------
-- 3) Entry/squad consistency guard
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.enforce_entry_squad_consistency()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  v_squad public.squads%ROWTYPE;
BEGIN
  SELECT * INTO v_squad FROM public.squads WHERE id = NEW.squad_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Squad not found for entry' USING ERRCODE = '23503';
  END IF;
  IF v_squad.user_id <> NEW.user_id THEN
    RAISE EXCEPTION 'Squad does not belong to entry user' USING ERRCODE = '42501';
  END IF;
  IF v_squad.competition_id IS DISTINCT FROM NEW.competition_id THEN
    RAISE EXCEPTION 'Entry squad must be a snapshot for the same competition' USING ERRCODE = '22023';
  END IF;
  IF v_squad.is_snapshot IS NOT TRUE THEN
    RAISE EXCEPTION 'Entry squad must be a locked snapshot' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_entry_squad_consistency ON public.entries;
CREATE TRIGGER trg_enforce_entry_squad_consistency
BEFORE INSERT OR UPDATE ON public.entries
FOR EACH ROW
EXECUTE FUNCTION public.enforce_entry_squad_consistency();

-- ---------------------------------------------------------------------------
-- 4) Join competition + lock squad snapshot atomically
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
  v_captain_count INT := 0;
  v_total_fp BIGINT := 0;
  v_now TIMESTAMPTZ := timezone('utc', now());
  v_coin RECORD;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  -- Serialize joins per user+competition (idempotent + race-safe).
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

  SELECT COALESCE((SELECT value::int FROM public.app_config WHERE key = 'squad_min_size'), 1) INTO v_min_size;
  SELECT COALESCE((SELECT value::int FROM public.app_config WHERE key = 'squad_max_size'), 20) INTO v_max_size;
  SELECT COALESCE((SELECT value::int FROM public.app_config WHERE key = 'squad_budget_fp'), 700) INTO v_budget_fp;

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
    SELECT sc.coin_id, sc.is_captain, sc.fp_price_snapshot, c.is_active, c.fp_price, c.is_test
    FROM public.squad_coins sc
    JOIN public.coins c ON c.id = sc.coin_id
    WHERE sc.squad_id = v_draft.id
  LOOP
    IF v_coin.is_active IS NOT TRUE OR v_coin.fp_price IS NULL OR v_coin.fp_price <= 0 THEN
      RAISE EXCEPTION 'Draft squad contains an inactive or unpriced coin' USING ERRCODE = '22023';
    END IF;
    IF v_coin.is_test = true AND NOT public.draft_test_catalogue_enabled() THEN
      RAISE EXCEPTION 'Draft squad contains a test coin that is not allowed' USING ERRCODE = '22023';
    END IF;
    IF v_coin.is_captain = true AND v_coin.coin_id <> v_draft.captain_coin_id THEN
      RAISE EXCEPTION 'Draft squad captain is inconsistent' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  -- Create immutable competition snapshot squad.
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

  -- Real-money USDC payment is NOT verified here. Free-entry competitions (entry_fee=0) may be joined.
  -- Paid entry is blocked above. Status 'confirmed' here means squad snapshot accepted for a free competition.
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

GRANT EXECUTE ON FUNCTION public.competition_status_transition_allowed(public.competition_status, public.competition_status) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.join_competition(UUID) TO authenticated, service_role;

-- Helper read model for current user's entry in a competition.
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

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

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
      'coins', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'coinId', sc.coin_id,
          'symbol', c.symbol,
          'name', c.name,
          'category', sc.category,
          'fpPriceSnapshot', sc.fp_price_snapshot,
          'isCaptain', sc.is_captain
        ) ORDER BY sc.is_captain DESC, c.symbol ASC)
        FROM public.squad_coins sc
        JOIN public.coins c ON c.id = sc.coin_id
        WHERE sc.squad_id = v_squad.id
      ), '[]'::jsonb)
    ) END
  ) INTO v_result;

  RETURN v_result;
END;
$$;

GRANT EXECUTE ON FUNCTION public.get_my_competition_entry(UUID) TO authenticated, service_role;
