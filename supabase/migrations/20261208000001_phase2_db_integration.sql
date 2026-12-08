-- Phase 2 Database Integration Migration (UNAPPLIED — review before applying)
-- Forward-only hardening & persistence integration:
-- 1) Fix ensure_fp_wallet ROW_COUNT type bug + add advisory lock & profile check
-- 2) Add non-negative balance & entry-type sign constraints on fp_wallets / fp_ledger
-- 3) Add atomic apply_fp_ledger_entry RPC, harden admin_award_fp (no self-award, active admin check), add get_my_fp_wallet RPC
-- 4) Add competitions.scoring_version (defaults to 'pct_change_v1', preserves existing competitions, prepares 'winsorized_mean_v2')
-- 5) Update save_draft_squad, get_my_draft_squad, join_competition, get_my_competition_entry for starter/substitute roles & FP wallet budget

BEGIN;

-- ---------------------------------------------------------------------------
-- 1) Harden FP Wallet & Ledger Constraints + Trigger search_path
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.prevent_fp_ledger_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'fp_ledger is append-only; use adjustment or refund entries';
END;
$$;

ALTER TABLE public.fp_wallets
  DROP CONSTRAINT IF EXISTS fp_wallets_balance_non_negative_chk;
ALTER TABLE public.fp_wallets
  ADD CONSTRAINT fp_wallets_balance_non_negative_chk CHECK (balance >= 0);

ALTER TABLE public.fp_ledger
  DROP CONSTRAINT IF EXISTS fp_ledger_balance_after_non_negative_chk;
ALTER TABLE public.fp_ledger
  ADD CONSTRAINT fp_ledger_balance_after_non_negative_chk CHECK (balance_after >= 0);

ALTER TABLE public.fp_ledger
  DROP CONSTRAINT IF EXISTS fp_ledger_entry_type_sign_chk;
ALTER TABLE public.fp_ledger
  ADD CONSTRAINT fp_ledger_entry_type_sign_chk CHECK (
    (entry_type IN ('spent', 'lost') AND delta < 0)
    OR (entry_type IN ('starting_grant', 'earned', 'admin_award', 'refund') AND delta > 0)
    OR (entry_type = 'adjustment' AND delta <> 0)
  );

-- ---------------------------------------------------------------------------
-- 2) Fix ensure_fp_wallet (INTEGER ROW_COUNT + advisory lock + profile guard)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ensure_fp_wallet(p_user_id UUID)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_inserted INTEGER := 0;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'user_id is required' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id) THEN
    RAISE EXCEPTION 'User profile not found' USING ERRCODE = 'P0002';
  END IF;

  -- Serialize wallet initialization per user to prevent duplicate creation races.
  PERFORM pg_advisory_xact_lock(hashtext('fp_wallet:' || p_user_id::text));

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
-- 3) Atomic General FP Ledger Entry RPC (SERVICE ROLE ONLY)
--    Tracks earned, lost, admin_award, spent, refund, and adjustment entries.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.apply_fp_ledger_entry(
  p_user_id UUID,
  p_entry_type TEXT,
  p_delta INTEGER,
  p_reason TEXT,
  p_idempotency_key TEXT,
  p_actor_id UUID DEFAULT NULL,
  p_competition_id UUID DEFAULT NULL,
  p_metadata JSONB DEFAULT '{}'::jsonb
)
RETURNS public.fp_ledger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_wallet public.fp_wallets%ROWTYPE;
  v_existing public.fp_ledger%ROWTYPE;
  v_row public.fp_ledger%ROWTYPE;
  v_balance INTEGER;
BEGIN
  IF v_caller_role <> 'service_role' THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;

  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'user_id is required' USING ERRCODE = '22023';
  END IF;

  IF p_entry_type NOT IN ('earned', 'lost', 'admin_award', 'spent', 'refund', 'adjustment') THEN
    RAISE EXCEPTION 'Invalid FP ledger entry_type: %', coalesce(p_entry_type, 'NULL') USING ERRCODE = '22023';
  END IF;

  IF p_delta IS NULL OR p_delta = 0 THEN
    RAISE EXCEPTION 'FP ledger delta must be a non-zero integer' USING ERRCODE = '22023';
  END IF;

  IF p_entry_type IN ('spent', 'lost') AND p_delta > 0 THEN
    RAISE EXCEPTION '% entries must have a negative delta', p_entry_type USING ERRCODE = '22023';
  END IF;

  IF p_entry_type IN ('earned', 'admin_award', 'refund') AND p_delta < 0 THEN
    RAISE EXCEPTION '% entries must have a positive delta', p_entry_type USING ERRCODE = '22023';
  END IF;

  IF p_entry_type = 'admin_award' AND p_actor_id IS NULL THEN
    RAISE EXCEPTION 'admin_award requires an administrator actor_id' USING ERRCODE = '22023';
  END IF;

  IF p_reason IS NULL OR length(trim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'FP ledger reason must be at least 3 characters' USING ERRCODE = '22023';
  END IF;

  IF p_idempotency_key IS NULL OR length(trim(p_idempotency_key)) = 0 THEN
    RAISE EXCEPTION 'idempotency_key is required' USING ERRCODE = '22023';
  END IF;

  -- Lock in consistent order: wallet lock then idempotency lock to prevent deadlocks & races.
  PERFORM pg_advisory_xact_lock(hashtext('fp_wallet:' || p_user_id::text));
  PERFORM pg_advisory_xact_lock(hashtext('fp_idemp:' || trim(p_idempotency_key)));

  SELECT * INTO v_existing FROM public.fp_ledger WHERE idempotency_key = trim(p_idempotency_key);
  IF FOUND THEN
    RETURN v_existing;
  END IF;

  PERFORM public.ensure_fp_wallet(p_user_id);
  SELECT * INTO v_wallet FROM public.fp_wallets WHERE user_id = p_user_id FOR UPDATE;
  v_balance := v_wallet.balance + p_delta;

  IF v_balance < 0 THEN
    RAISE EXCEPTION 'Insufficient FP balance (% available, attempted %)', v_wallet.balance, p_delta
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.fp_ledger (
    user_id, entry_type, delta, balance_after, reason, idempotency_key, actor_id, competition_id, metadata
  ) VALUES (
    p_user_id,
    p_entry_type,
    p_delta,
    v_balance,
    trim(p_reason),
    trim(p_idempotency_key),
    p_actor_id,
    p_competition_id,
    coalesce(p_metadata, '{}'::jsonb)
  )
  RETURNING * INTO v_row;

  UPDATE public.fp_wallets
  SET balance = v_balance, updated_at = now()
  WHERE user_id = p_user_id;

  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_fp_ledger_entry(UUID, TEXT, INTEGER, TEXT, TEXT, UUID, UUID, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_fp_ledger_entry(UUID, TEXT, INTEGER, TEXT, TEXT, UUID, UUID, JSONB) TO service_role;

-- ---------------------------------------------------------------------------
-- 4) Hardened Authorized Admin FP Award RPC (SERVICE ROLE ONLY)
--    - Unlimited authorized FP rewards (no finite admin reward balance)
--    - Active admin / super_admin required
--    - Cannot award FP to self
--    - Records administrator_id, recipient_id, amount, reason, and timestamp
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
  v_admin_status TEXT;
BEGIN
  IF v_caller_role <> 'service_role' THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_administrator_id IS NULL OR p_recipient_id IS NULL THEN
    RAISE EXCEPTION 'administrator_id and recipient_id are required' USING ERRCODE = '22023';
  END IF;
  IF p_administrator_id = p_recipient_id THEN
    RAISE EXCEPTION 'Administrators cannot award FP to themselves' USING ERRCODE = '42501';
  END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'FP reward amount must be a positive integer' USING ERRCODE = '22023';
  END IF;
  IF p_reason IS NULL OR length(trim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'FP reward reason must be at least 3 characters' USING ERRCODE = '22023';
  END IF;

  SELECT role::text, status::text INTO v_admin_role, v_admin_status
  FROM public.profiles
  WHERE id = p_administrator_id;

  IF v_admin_role IS NULL OR v_admin_role NOT IN ('admin', 'super_admin') THEN
    RAISE EXCEPTION 'Actor is not an authorized administrator' USING ERRCODE = '42501';
  END IF;
  IF v_admin_status IS DISTINCT FROM 'active' THEN
    RAISE EXCEPTION 'Administrator account is not active' USING ERRCODE = '42501';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_recipient_id) THEN
    RAISE EXCEPTION 'Recipient user not found' USING ERRCODE = 'P0002';
  END IF;

  RETURN public.apply_fp_ledger_entry(
    p_user_id := p_recipient_id,
    p_entry_type := 'admin_award',
    p_delta := p_amount,
    p_reason := trim(p_reason),
    p_idempotency_key := trim(p_idempotency_key),
    p_actor_id := p_administrator_id,
    p_competition_id := NULL,
    p_metadata := coalesce(p_metadata, '{}'::jsonb) || jsonb_build_object(
      'administratorId', p_administrator_id,
      'administratorRole', v_admin_role,
      'recipientId', p_recipient_id,
      'awardedAt', timezone('utc', now())
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.admin_award_fp(UUID, UUID, INTEGER, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_award_fp(UUID, UUID, INTEGER, TEXT, TEXT, JSONB) TO service_role;

-- ---------------------------------------------------------------------------
-- 5) Authenticated User Read/Init RPC for FP Wallet (initializes 700 FP once)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_my_fp_wallet()
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_balance INTEGER := 700;
  v_entries JSONB;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;

  PERFORM public.ensure_fp_wallet(v_uid);

  SELECT balance INTO v_balance FROM public.fp_wallets WHERE user_id = v_uid;

  SELECT coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', l.id,
        'userId', l.user_id,
        'entryType', l.entry_type,
        'delta', l.delta,
        'balanceAfter', l.balance_after,
        'reason', l.reason,
        'idempotencyKey', l.idempotency_key,
        'actorId', l.actor_id,
        'competitionId', l.competition_id,
        'createdAt', l.created_at,
        'metadata', l.metadata
      ) ORDER BY l.created_at DESC, l.id DESC
    ),
    '[]'::jsonb
  ) INTO v_entries
  FROM (
    SELECT * FROM public.fp_ledger
    WHERE user_id = v_uid
    ORDER BY created_at DESC, id DESC
    LIMIT 100
  ) l;

  RETURN jsonb_build_object(
    'userId', v_uid,
    'balance', coalesce(v_balance, 700),
    'entries', v_entries
  );
END;
$$;

REVOKE ALL ON FUNCTION public.get_my_fp_wallet() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_fp_wallet() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6) Competition Scoring Version Column (preserves pct_change_v1 on existing rows)
-- ---------------------------------------------------------------------------
ALTER TABLE public.competitions
  ADD COLUMN IF NOT EXISTS scoring_version TEXT NOT NULL DEFAULT 'pct_change_v1'
  CHECK (scoring_version IN ('pct_change_v1', 'winsorized_mean_v2'));

-- ---------------------------------------------------------------------------
-- 7) Update save_draft_squad: persist starter/substitute roles, captain-is-starter,
--    max 20 characters, and enforce user's available FP wallet balance
-- ---------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.save_draft_squad(uuid, text, uuid, uuid[]);

CREATE OR REPLACE FUNCTION public.save_draft_squad(
  p_squad_id UUID,
  p_name TEXT,
  p_captain_coin_id UUID,
  p_coin_ids UUID[],
  p_substitute_coin_ids UUID[] DEFAULT ARRAY[]::UUID[]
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
  v_total_fp INTEGER := 0;
  v_coin_count INTEGER := 0;
  v_distinct_count INTEGER := 0;
  v_sub_ids UUID[] := coalesce(p_substitute_coin_ids, ARRAY[]::UUID[]);
  v_starter_count INTEGER := 0;
  v_min_size INT := 1;
  v_max_size INT := 20;
  v_budget_fp INT := 700;
  v_coin RECORD;
  v_now TIMESTAMPTZ := now();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required' USING ERRCODE = '42501';
  END IF;
  IF p_captain_coin_id IS NULL THEN
    RAISE EXCEPTION 'Captain coin is required' USING ERRCODE = '22023';
  END IF;
  IF p_coin_ids IS NULL OR coalesce(array_length(p_coin_ids, 1), 0) = 0 THEN
    RAISE EXCEPTION 'At least one coin is required' USING ERRCODE = '22023';
  END IF;

  SELECT
    coalesce((SELECT (value_json)::int FROM public.app_config WHERE key = 'squad_min_size'), 1),
    LEAST(20, coalesce((SELECT (value_json)::int FROM public.app_config WHERE key = 'squad_max_size'), 20)),
    coalesce((SELECT (value_json)::int FROM public.app_config WHERE key = 'squad_budget_fp'), 700)
  INTO v_min_size, v_max_size, v_budget_fp;

  -- Use the user's FP wallet balance (initializing 700 FP once if missing).
  PERFORM public.ensure_fp_wallet(v_user_id);
  SELECT coalesce(w.balance, v_budget_fp) INTO v_budget_fp
  FROM public.fp_wallets w
  WHERE w.user_id = v_user_id;

  v_coin_count := array_length(p_coin_ids, 1);
  SELECT count(DISTINCT c) INTO v_distinct_count FROM unnest(p_coin_ids) AS c;
  IF v_distinct_count <> v_coin_count THEN
    RAISE EXCEPTION 'Duplicate coins are not allowed' USING ERRCODE = '22023';
  END IF;
  IF v_coin_count < v_min_size OR v_coin_count > v_max_size THEN
    RAISE EXCEPTION 'Squad size must be between % and % coins', v_min_size, v_max_size USING ERRCODE = '22023';
  END IF;
  IF NOT (p_captain_coin_id = ANY(p_coin_ids)) THEN
    RAISE EXCEPTION 'Captain must be one of the selected coins' USING ERRCODE = '22023';
  END IF;

  -- Every substitute must belong to the selected squad.
  IF EXISTS (SELECT 1 FROM unnest(v_sub_ids) AS s WHERE NOT (s = ANY(p_coin_ids))) THEN
    RAISE EXCEPTION 'Substitutes must be selected squad coins' USING ERRCODE = '22023';
  END IF;

  -- Captain must be a starter, never a substitute.
  IF p_captain_coin_id = ANY(v_sub_ids) THEN
    RAISE EXCEPTION 'Captain must be a starting character, not a substitute' USING ERRCODE = '22023';
  END IF;

  SELECT count(*) INTO v_starter_count
  FROM unnest(p_coin_ids) AS c
  WHERE NOT (c = ANY(v_sub_ids));

  IF v_starter_count < 1 THEN
    RAISE EXCEPTION 'Squad must have at least one starting character' USING ERRCODE = '22023';
  END IF;

  -- Stablecoin guard
  IF EXISTS (
    SELECT 1 FROM public.coins c
    WHERE c.id = ANY(p_coin_ids)
      AND public.is_stablecoin_coin(c.symbol, c.name, c.coingecko_id)
  ) THEN
    RAISE EXCEPTION 'Stablecoins are not allowed in fantasy squads' USING ERRCODE = '22023';
  END IF;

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

  FOR v_coin IN
    SELECT c.id, c.category, c.fp_price, c.is_active, c.is_test
    FROM public.coins c
    WHERE c.id = ANY(p_coin_ids)
    FOR SHARE
  LOOP
    IF v_coin.is_active IS NOT TRUE THEN RAISE EXCEPTION 'Coin % is not active', v_coin.id; END IF;
    IF v_coin.fp_price IS NULL THEN RAISE EXCEPTION 'Coin % does not have an approved FP price', v_coin.id; END IF;
    IF v_coin.fp_price < 1 OR v_coin.fp_price > 700 THEN RAISE EXCEPTION 'Coin % has an invalid FP price', v_coin.id; END IF;
    IF coalesce(v_coin.is_test, false) = true AND NOT public.draft_test_catalogue_enabled() THEN
      RAISE EXCEPTION 'Test catalogue coins are not allowed in this environment';
    END IF;
    v_total_fp := v_total_fp + v_coin.fp_price;
  END LOOP;

  IF (SELECT count(*) FROM public.coins c WHERE c.id = ANY(p_coin_ids)) <> v_coin_count THEN
    RAISE EXCEPTION 'One or more selected coins do not exist' USING ERRCODE = '22023';
  END IF;
  IF v_total_fp > v_budget_fp THEN
    RAISE EXCEPTION 'Squad exceeds FP budget (% > %)', v_total_fp, v_budget_fp USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.squad_coins sc WHERE sc.squad_id = v_squad.id;
  INSERT INTO public.squad_coins (squad_id, coin_id, category, fp_price_snapshot, is_captain, role)
  SELECT
    v_squad.id,
    c.id,
    c.category,
    c.fp_price,
    (c.id = p_captain_coin_id),
    CASE WHEN c.id = ANY(v_sub_ids) THEN 'substitute' ELSE 'starter' END
  FROM public.coins c
  WHERE c.id = ANY(p_coin_ids);

  UPDATE public.squads
  SET name = coalesce(nullif(trim(coalesce(p_name, '')), ''), name),
      captain_coin_id = p_captain_coin_id,
      total_fp = v_total_fp,
      updated_at = v_now
  WHERE id = v_squad.id
  RETURNING * INTO v_squad;

  IF NOT EXISTS (
    SELECT 1 FROM public.squad_coins sc
    WHERE sc.squad_id = v_squad.id
      AND sc.coin_id = v_squad.captain_coin_id
      AND sc.is_captain = true
      AND sc.role = 'starter'
  ) THEN
    RAISE EXCEPTION 'Captain invariant violated' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY SELECT v_squad.id, v_squad.user_id, v_squad.captain_coin_id, v_squad.total_fp, v_coin_count, v_squad.updated_at;
END;
$$;

REVOKE ALL ON FUNCTION public.save_draft_squad(UUID, TEXT, UUID, UUID[], UUID[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_draft_squad(UUID, TEXT, UUID, UUID[], UUID[]) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 8) Update get_my_draft_squad & get_my_competition_entry to include role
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
          'fpPriceSnapshot', sc.fp_price_snapshot,
          'isCaptain', sc.is_captain,
          'role', sc.role
        ) ORDER BY sc.is_captain DESC, (sc.role = 'starter') DESC, sc.fp_price_snapshot DESC, sc.coin_id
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
          'fpPriceSnapshot', sc.fp_price_snapshot,
          'isCaptain', sc.is_captain,
          'role', sc.role
        ) ORDER BY sc.is_captain DESC, (sc.role = 'starter') DESC, c.symbol ASC)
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
-- 9) Update join_competition: snapshot roles & live FP salaries, validate against
--    user's available FP wallet balance, keep paid entries disabled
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

  -- Create immutable competition snapshot squad (including roles and current FP salaries).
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

COMMIT;
