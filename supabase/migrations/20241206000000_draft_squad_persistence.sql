-- Milestone 1: secure draft squad persistence
-- Creates transactional draft-squad save RPC, fixes draft squad_coins RLS,
-- adds draft/catalogue integrity guards, and adds dev-only test catalogue support.
-- IMPORTANT: do not apply to hosted Supabase automatically.
BEGIN;

ALTER TABLE public.coins ADD COLUMN IF NOT EXISTS is_test BOOLEAN NOT NULL DEFAULT FALSE;
COMMENT ON COLUMN public.coins.is_test IS 'True only for explicitly labelled development/test catalogue rows. Test rows must never be treated as production gameplay coins.';
COMMENT ON COLUMN public.coins.fp_price IS 'Fantasy Points price. NULL means unpriced/unapproved. For is_test=true rows this is a development-only FP value.';

CREATE TABLE IF NOT EXISTS public.app_runtime_flags (
  key TEXT PRIMARY KEY,
  bool_value BOOLEAN NOT NULL DEFAULT FALSE,
  description TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.app_runtime_flags ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Service role full access app runtime flags" ON public.app_runtime_flags;
CREATE POLICY "Service role full access app runtime flags" ON public.app_runtime_flags
  FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');
REVOKE ALL ON TABLE public.app_runtime_flags FROM PUBLIC;
REVOKE ALL ON TABLE public.app_runtime_flags FROM anon;
REVOKE ALL ON TABLE public.app_runtime_flags FROM authenticated;
GRANT ALL ON TABLE public.app_runtime_flags TO service_role;
INSERT INTO public.app_runtime_flags (key, bool_value, description)
VALUES ('draft_test_catalogue_enabled', FALSE, 'When true, save_draft_squad may accept coins where is_test=true. Intended for local/dev environments only.')
ON CONFLICT (key) DO NOTHING;
DROP TRIGGER IF EXISTS update_app_runtime_flags_updated_at ON public.app_runtime_flags;
CREATE TRIGGER update_app_runtime_flags_updated_at BEFORE UPDATE ON public.app_runtime_flags
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column();

DROP POLICY IF EXISTS "Public can read active coins" ON public.coins;
DROP POLICY IF EXISTS "Public can read active non-test coins" ON public.coins;

CREATE OR REPLACE FUNCTION public.draft_test_catalogue_enabled()
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE((SELECT bool_value FROM public.app_runtime_flags WHERE key = 'draft_test_catalogue_enabled'), FALSE);
$$;
REVOKE ALL ON FUNCTION public.draft_test_catalogue_enabled() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.draft_test_catalogue_enabled() FROM anon;
REVOKE ALL ON FUNCTION public.draft_test_catalogue_enabled() FROM authenticated;
GRANT EXECUTE ON FUNCTION public.draft_test_catalogue_enabled() TO service_role;

-- Public reads: active production coins always; active test coins only when the
-- local/dev runtime flag is explicitly enabled. Default is false.
CREATE POLICY "Public can read active coins" ON public.coins
  FOR SELECT USING (
    is_active = TRUE
    AND (
      is_test = FALSE
      OR (is_test = TRUE AND public.draft_test_catalogue_enabled())
    )
  );

CREATE UNIQUE INDEX IF NOT EXISTS squads_one_draft_per_user_idx ON public.squads (user_id) WHERE competition_id IS NULL AND is_snapshot = FALSE;
CREATE UNIQUE INDEX IF NOT EXISTS squad_coins_one_captain_per_squad_idx ON public.squad_coins (squad_id) WHERE is_captain = TRUE;

CREATE OR REPLACE FUNCTION public.enforce_squad_captain_consistency() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE captain_squad_id UUID; captain_is_flagged BOOLEAN;
BEGIN
  IF NEW.captain_coin_id IS NULL THEN RETURN NEW; END IF;
  SELECT sc.squad_id, sc.is_captain INTO captain_squad_id, captain_is_flagged
  FROM public.squad_coins sc WHERE sc.squad_id = NEW.id AND sc.coin_id = NEW.captain_coin_id LIMIT 1;
  IF captain_squad_id IS NULL THEN RETURN NEW; END IF;
  IF captain_is_flagged IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'captain_coin_id must reference the captain squad_coin row'; END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS enforce_squad_captain_consistency ON public.squads;
CREATE TRIGGER enforce_squad_captain_consistency AFTER INSERT OR UPDATE OF captain_coin_id ON public.squads
  FOR EACH ROW EXECUTE FUNCTION public.enforce_squad_captain_consistency();

-- Prevent direct client table mutations that bypass authoritative RPC validation.
DROP POLICY IF EXISTS "Users can create own squads" ON public.squads;
DROP POLICY IF EXISTS "Users can update own squads before registration closes" ON public.squads;

DROP POLICY IF EXISTS "Users can manage own squad coins before registration closes" ON public.squad_coins;
DROP POLICY IF EXISTS "Users can view own squad coins" ON public.squad_coins;
DROP POLICY IF EXISTS "Users can insert own draft squad coins" ON public.squad_coins;
DROP POLICY IF EXISTS "Users can update own draft squad coins" ON public.squad_coins;
DROP POLICY IF EXISTS "Users can delete own draft squad coins" ON public.squad_coins;
DROP POLICY IF EXISTS "Users can manage own competition squad coins before registration closes" ON public.squad_coins;
-- Read-only for owners. Mutations go through SECURITY DEFINER RPCs that enforce
-- budget/category/captain/coin-eligibility invariants atomically.
CREATE POLICY "Users can view own squad coins" ON public.squad_coins FOR SELECT USING (
  EXISTS (SELECT 1 FROM public.squads s WHERE s.id = squad_coins.squad_id AND s.user_id = auth.uid()));

CREATE OR REPLACE FUNCTION public.save_draft_squad(p_squad_id UUID, p_name TEXT, p_captain_coin_id UUID, p_coin_ids UUID[])
RETURNS TABLE (squad_id UUID, user_id UUID, captain_coin_id UUID, total_fp INTEGER, coin_count INTEGER, saved_at TIMESTAMPTZ)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_squad public.squads%ROWTYPE;
  v_existing_draft_id UUID;
  v_distinct_coin_count INTEGER;
  v_distinct_category_count INTEGER;
  v_captain_count INTEGER;
  v_total_fp INTEGER;
  v_test_coin_count INTEGER;
  v_allow_test_catalogue BOOLEAN := FALSE;
  v_missing_categories TEXT[];
  v_now TIMESTAMPTZ := NOW();
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501'; END IF;
  IF p_coin_ids IS NULL OR array_length(p_coin_ids, 1) IS DISTINCT FROM 5 THEN RAISE EXCEPTION 'Squad must contain exactly 5 coins'; END IF;
  SELECT COUNT(DISTINCT c) INTO v_distinct_coin_count FROM unnest(p_coin_ids) AS c;
  IF v_distinct_coin_count <> 5 THEN RAISE EXCEPTION 'Squad coins must be distinct'; END IF;
  IF p_captain_coin_id IS NULL OR NOT (p_captain_coin_id = ANY (p_coin_ids)) THEN RAISE EXCEPTION 'Captain must be one of the selected squad coins'; END IF;
  SELECT COALESCE(bool_value, FALSE) INTO v_allow_test_catalogue FROM public.app_runtime_flags WHERE key = 'draft_test_catalogue_enabled';
  SELECT s.id INTO v_existing_draft_id FROM public.squads s WHERE s.user_id = v_uid AND s.competition_id IS NULL AND s.is_snapshot = FALSE ORDER BY s.created_at ASC FOR UPDATE;
  IF p_squad_id IS NOT NULL THEN
    SELECT * INTO v_squad FROM public.squads s WHERE s.id = p_squad_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Squad not found'; END IF;
    IF v_squad.user_id <> v_uid THEN RAISE EXCEPTION 'Squad not found'; END IF;
    IF v_squad.competition_id IS NOT NULL OR v_squad.is_snapshot THEN RAISE EXCEPTION 'Only draft squads can be saved by this endpoint'; END IF;
  ELSE
    IF v_existing_draft_id IS NOT NULL THEN
      SELECT * INTO v_squad FROM public.squads s WHERE s.id = v_existing_draft_id FOR UPDATE;
    ELSE
      INSERT INTO public.squads (user_id, competition_id, name, captain_coin_id, total_fp, is_snapshot)
      VALUES (v_uid, NULL, NULLIF(trim(p_name), ''), NULL, 0, FALSE) RETURNING * INTO v_squad;
    END IF;
  END IF;
  IF v_existing_draft_id IS NOT NULL AND v_squad.id <> v_existing_draft_id THEN RAISE EXCEPTION 'A draft squad already exists for this user; use the existing draft'; END IF;
  WITH selected AS (SELECT unnest(p_coin_ids) AS coin_id),
       rows AS (SELECT c.id, c.category, c.fp_price, c.is_active, c.is_test FROM public.coins c JOIN selected s ON s.coin_id = c.id FOR SHARE)
  SELECT COUNT(*), COUNT(DISTINCT category), COALESCE(SUM(fp_price), 0), COUNT(*) FILTER (WHERE is_test = TRUE)
    INTO v_distinct_coin_count, v_distinct_category_count, v_total_fp, v_test_coin_count FROM rows;
  IF v_distinct_coin_count <> 5 THEN RAISE EXCEPTION 'One or more selected coins do not exist'; END IF;
  IF EXISTS (SELECT 1 FROM public.coins c WHERE c.id = ANY (p_coin_ids) AND (c.is_active IS DISTINCT FROM TRUE OR c.fp_price IS NULL)) THEN
    RAISE EXCEPTION 'All selected coins must be active and have an FP price'; END IF;
  IF v_test_coin_count > 0 AND NOT v_allow_test_catalogue THEN RAISE EXCEPTION 'Test catalogue coins are not allowed in this environment'; END IF;
  SELECT ARRAY(SELECT cat::TEXT FROM unnest(enum_range(NULL::public.coin_category)) AS cat EXCEPT SELECT c.category::TEXT FROM public.coins c WHERE c.id = ANY (p_coin_ids)) INTO v_missing_categories;
  IF COALESCE(array_length(v_missing_categories, 1), 0) > 0 OR v_distinct_category_count <> 5 THEN RAISE EXCEPTION 'Squad must include exactly one coin from each category'; END IF;
  IF v_total_fp > 700 THEN RAISE EXCEPTION 'Squad exceeds 700 FP budget (% FP)', v_total_fp; END IF;
  DELETE FROM public.squad_coins sc WHERE sc.squad_id = v_squad.id;
  INSERT INTO public.squad_coins (squad_id, coin_id, category, fp_price_snapshot, is_captain)
  SELECT v_squad.id, c.id, c.category, c.fp_price, (c.id = p_captain_coin_id) FROM public.coins c WHERE c.id = ANY (p_coin_ids);
  SELECT COUNT(*) INTO v_captain_count FROM public.squad_coins sc WHERE sc.squad_id = v_squad.id AND sc.is_captain = TRUE;
  IF v_captain_count <> 1 THEN RAISE EXCEPTION 'Exactly one captain is required'; END IF;
  UPDATE public.squads SET name = COALESCE(NULLIF(trim(p_name), ''), name), captain_coin_id = p_captain_coin_id, total_fp = v_total_fp, updated_at = v_now
  WHERE id = v_squad.id RETURNING * INTO v_squad;
  IF NOT EXISTS (SELECT 1 FROM public.squad_coins sc WHERE sc.squad_id = v_squad.id AND sc.coin_id = v_squad.captain_coin_id AND sc.is_captain = TRUE) THEN
    RAISE EXCEPTION 'Captain invariant violated'; END IF;
  RETURN QUERY SELECT v_squad.id, v_squad.user_id, v_squad.captain_coin_id, v_squad.total_fp, 5, v_squad.updated_at;
END;
$$;

REVOKE ALL ON FUNCTION public.save_draft_squad(UUID, TEXT, UUID, UUID[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.save_draft_squad(UUID, TEXT, UUID, UUID[]) FROM anon;
GRANT EXECUTE ON FUNCTION public.save_draft_squad(UUID, TEXT, UUID, UUID[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_draft_squad(UUID, TEXT, UUID, UUID[]) TO service_role;

CREATE OR REPLACE FUNCTION public.get_my_draft_squad() RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_uid UUID := auth.uid(); v_squad public.squads%ROWTYPE; v_result JSONB;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_squad FROM public.squads s WHERE s.user_id = v_uid AND s.competition_id IS NULL AND s.is_snapshot = FALSE ORDER BY s.created_at ASC LIMIT 1;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT jsonb_build_object('id', v_squad.id, 'userId', v_squad.user_id, 'competitionId', v_squad.competition_id, 'name', v_squad.name, 'captainCoinId', v_squad.captain_coin_id, 'totalFP', v_squad.total_fp, 'isSnapshot', v_squad.is_snapshot, 'createdAt', v_squad.created_at, 'updatedAt', v_squad.updated_at,
    'coins', COALESCE((SELECT jsonb_agg(jsonb_build_object('coinId', sc.coin_id, 'category', sc.category, 'fpPriceSnapshot', sc.fp_price_snapshot, 'isCaptain', sc.is_captain) ORDER BY sc.category) FROM public.squad_coins sc WHERE sc.squad_id = v_squad.id), '[]'::jsonb)
  ) INTO v_result;
  RETURN v_result;
END;
$$;
REVOKE ALL ON FUNCTION public.get_my_draft_squad() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_my_draft_squad() FROM anon;
GRANT EXECUTE ON FUNCTION public.get_my_draft_squad() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_draft_squad() TO service_role;
COMMIT;
