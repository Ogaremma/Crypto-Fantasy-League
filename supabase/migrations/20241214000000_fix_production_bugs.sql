-- Production bug fixes and stablecoin enforcement
BEGIN;

-- 1) Fix claim_market_job ambiguity: drop the 3-arg version to force 4-arg with default stale recovery
DROP FUNCTION IF EXISTS public.claim_market_job(text, text, uuid);

-- 2) Stablecoin enforcement helper
CREATE OR REPLACE FUNCTION public.is_stablecoin_coin(
  p_symbol text,
  p_name text,
  p_provider_id text
) RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT (
    LOWER(p_provider_id) = ANY(ARRAY['tether','usd-coin','dai','first-digital-usd','ethena-usde','usds','frax','true-usd','paypal-usd','gusd','usdd','fdusd','pyusd','eurc','usdb','binance-usd','magic-internet-money','gho','paxos-standard','usdl','usdy','usd0','seur','xaut','dola','lqty-usd','liquity-usd','alchemix-usd','alusd','spice-usd','nusd','mimatic','mai','ageur','eurt','stasis-euro','reserve-rights','rsr','reserve','vgho','crvusa','crvusd','stabl-fi','stabl','mountain-protocol-usdm','usdm','standard-euro','sdt','eusd'])
    OR UPPER(p_symbol) = ANY(ARRAY['USDT','USDC','DAI','FDUSD','USDE','USDS','FRAX','TUSD','PYUSD','GUSD','USDD','EURC','USDB','BUSD','SUSD','LUSD','USDP','USDL','USDY','USD0','GHO','MIM','SEUR','EURS','XAUT','DOLA','USD','ALUSD','MAI','AGEUR','EURT','EURS','RSR','CRVUSD','USDM','EUSD','USDC.E','USDT.E','AXLUSDC','WUSDC','WUSDT','MUSD','ZUSD','OUSD','VUSD','KUSD','BUSD.E'])
    OR p_name ILIKE '%stablecoin%'
    OR p_name ILIKE '%usd coin%'
    OR p_name ILIKE '%tether%'
    OR p_name ILIKE '%euro coin%'
    OR p_name ILIKE '%dollar-pegged%'
  );
$$;

-- 3) Deactivate existing stablecoins
UPDATE public.coins 
SET is_active = FALSE, eligibility_status = 'ineligible', eligibility_reason = 'Stablecoins are excluded from fantasy characters'
WHERE public.is_stablecoin_coin(symbol, name, coingecko_id);

-- 4) Fix save_draft_squad: update signature and check for stablecoins
CREATE OR REPLACE FUNCTION public.save_draft_squad(
  p_squad_id uuid,
  p_name text,
  p_captain_coin_id uuid,
  p_coin_ids uuid[]
)
returns table (
  squad_id uuid,
  user_id uuid,
  captain_coin_id uuid,
  total_fp integer,
  coin_count integer,
  saved_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_squad public.squads%rowtype;
  v_existing_draft_id uuid;
  v_total_fp integer := 0;
  v_coin_count integer := 0;
  v_distinct_count integer := 0;
  v_min_size int;
  v_max_size int;
  v_budget_fp int;
  v_coin record;
  v_now timestamptz := now();
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  if p_captain_coin_id is null then raise exception 'Captain coin is required'; end if;
  if p_coin_ids is null or coalesce(array_length(p_coin_ids, 1), 0) = 0 then
    raise exception 'At least one coin is required';
  end if;

  select 
    coalesce((select (value_json)::int from public.app_config where key='squad_min_size'), 1),
    coalesce((select (value_json)::int from public.app_config where key='squad_max_size'), 20),
    coalesce((select (value_json)::int from public.app_config where key='squad_budget_fp'), 700)
  into v_min_size, v_max_size, v_budget_fp;

  v_coin_count := array_length(p_coin_ids, 1);
  select count(distinct c) into v_distinct_count from unnest(p_coin_ids) as c;
  if v_distinct_count <> v_coin_count then raise exception 'Duplicate coins are not allowed'; end if;
  if v_coin_count < v_min_size or v_coin_count > v_max_size then
    raise exception 'Squad size must be between % and % coins', v_min_size, v_max_size;
  end if;
  if not (p_captain_coin_id = any(p_coin_ids)) then
    raise exception 'Captain must be one of the selected coins';
  end if;

  -- Stablecoin guard
  if exists (
    select 1 from public.coins c 
    where c.id = any(p_coin_ids) 
    and public.is_stablecoin_coin(c.symbol, c.name, c.coingecko_id)
  ) then
    raise exception 'Stablecoins are not allowed in fantasy squads' using errcode = '22023';
  end if;

  select s.id into v_existing_draft_id
  from public.squads s
  where s.user_id = v_user_id and s.competition_id is null and s.is_snapshot = false
  order by s.updated_at desc nulls last, s.created_at asc
  limit 1
  for update;

  if p_squad_id is not null then
    select * into v_squad from public.squads s where s.id = p_squad_id for update;
    if not found then raise exception 'Squad not found'; end if;
    if v_squad.user_id <> v_user_id then raise exception 'Squad not found'; end if;
    if v_squad.competition_id is not null or v_squad.is_snapshot then
      raise exception 'Only draft squads can be saved by this endpoint';
    end if;
  else
    if v_existing_draft_id is not null then
      select * into v_squad from public.squads s where s.id = v_existing_draft_id for update;
    else
      insert into public.squads (user_id, competition_id, name, captain_coin_id, total_fp, is_snapshot)
      values (v_user_id, null, nullif(trim(coalesce(p_name,'')), ''), null, 0, false)
      returning * into v_squad;
    end if;
  end if;

  if v_existing_draft_id is not null and v_squad.id <> v_existing_draft_id then
    raise exception 'A draft squad already exists for this user; use the existing draft';
  end if;

  for v_coin in
    select c.id, c.category, c.fp_price, c.is_active, c.is_test
    from public.coins c
    where c.id = any(p_coin_ids)
    for share
  loop
    if v_coin.is_active is not true then raise exception 'Coin % is not active', v_coin.id; end if;
    if v_coin.fp_price is null then raise exception 'Coin % does not have an approved FP price', v_coin.id; end if;
    if v_coin.fp_price < 1 or v_coin.fp_price > 700 then raise exception 'Coin % has an invalid FP price', v_coin.id; end if;
    if coalesce(v_coin.is_test, false) = true and not public.draft_test_catalogue_enabled() then
      raise exception 'Test catalogue coins are not allowed in this environment';
    end if;
    v_total_fp := v_total_fp + v_coin.fp_price;
  end loop;

  if (select count(*) from public.coins c where c.id = any(p_coin_ids)) <> v_coin_count then
    raise exception 'One or more selected coins do not exist';
  end if;
  if v_total_fp > v_budget_fp then
    raise exception 'Squad exceeds FP budget (% > %)', v_total_fp, v_budget_fp;
  end if;

  delete from public.squad_coins sc where sc.squad_id = v_squad.id;
  insert into public.squad_coins (squad_id, coin_id, category, fp_price_snapshot, is_captain)
  select v_squad.id, c.id, c.category, c.fp_price, (c.id = p_captain_coin_id)
  from public.coins c where c.id = any(p_coin_ids);

  update public.squads
  set name = coalesce(nullif(trim(coalesce(p_name,'')), ''), name),
      captain_coin_id = p_captain_coin_id,
      total_fp = v_total_fp,
      updated_at = v_now
  where id = v_squad.id
  returning * into v_squad;

  if not exists (select 1 from public.squad_coins sc where sc.squad_id = v_squad.id and sc.coin_id = v_squad.captain_coin_id and sc.is_captain = true) then
    raise exception 'Captain invariant violated';
  end if;

  return query select v_squad.id, v_squad.user_id, v_squad.captain_coin_id, v_squad.total_fp, v_coin_count, v_squad.updated_at;
end;
$$;

-- 5) Fix join_competition: fix app_config column name and add stablecoin check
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
      'financiallyConfirmed', (v_existing_entry.status = 'confirmed')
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

  -- FIX: value_json instead of value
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
    -- Stablecoin check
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

COMMIT;
