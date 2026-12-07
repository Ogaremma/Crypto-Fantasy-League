-- Flexible squads + scoring snapshots + points wallet
-- Local/dev migration only. Do NOT apply to hosted Supabase without approval.

begin;

-- Squad config (documented defaults; admin-configurable later)
create table if not exists public.app_config (
  key text primary key,
  value_json jsonb not null,
  description text,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id)
);
alter table public.app_config enable row level security;
drop policy if exists "app_config_read_all" on public.app_config;
create policy "app_config_read_all" on public.app_config for select using (true);
drop policy if exists "app_config_admin_write" on public.app_config;
create policy "app_config_admin_write" on public.app_config for all
  using (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','super_admin')))
  with check (exists (select 1 from public.profiles p where p.id = auth.uid() and p.role in ('admin','super_admin')));

insert into public.app_config (key, value_json, description) values
  ('squad_min_size', '1'::jsonb, 'Minimum number of assets in a squad'),
  ('squad_max_size', '20'::jsonb, 'Maximum number of assets in a squad (budget still applies)'),
  ('squad_budget_fp', '700'::jsonb, 'Total FP squad-building budget'),
  ('captain_multiplier', '2'::jsonb, 'Captain score multiplier'),
  ('scoring_formula_version', '"pct_change_v1"'::jsonb, 'Scoring formula version identifier'),
  ('points_per_percent', '1'::jsonb, 'Fantasy points awarded per 1% price movement')
on conflict (key) do nothing;

create or replace function public.get_squad_config()
returns table(min_size int, max_size int, budget_fp int, captain_multiplier numeric)
language sql stable security definer set search_path = public as $$
  select
    coalesce((select (value_json)::int from public.app_config where key='squad_min_size'), 1),
    coalesce((select (value_json)::int from public.app_config where key='squad_max_size'), 20),
    coalesce((select (value_json)::int from public.app_config where key='squad_budget_fp'), 700),
    coalesce((select (value_json)::numeric from public.app_config where key='captain_multiplier'), 2);
$$;
revoke all on function public.get_squad_config() from public, anon;
grant execute on function public.get_squad_config() to authenticated, service_role;

-- Align with Milestone 1 local patch: allow authenticated to call test-catalogue flag check (used by RLS/policies in some environments)
grant execute on function public.draft_test_catalogue_enabled() to authenticated;


-- Relax fixed 5-coin / one-per-category squad constraints
alter table public.squad_coins drop constraint if exists squad_coins_squad_id_category_key;
drop index if exists public.squad_coins_one_captain_per_squad_idx;
create unique index if not exists squad_coins_one_captain_per_squad_idx on public.squad_coins (squad_id) where is_captain = true;

-- Coin identity metadata (non-breaking additions)
alter table public.coins add column if not exists network text;
alter table public.coins add column if not exists contract_address text;
alter table public.coins add column if not exists asset_ref text;

-- Extend existing price_snapshots table (do not recreate)
alter table public.price_snapshots add column if not exists is_valid boolean not null default true;
alter table public.price_snapshots add column if not exists metadata jsonb not null default '{}'::jsonb;
-- Required snapshot integrity for competition scoring (one opening/closing per coin per competition)
create unique index if not exists price_snapshots_competition_coin_type_uidx
  on public.price_snapshots (competition_id, coin_id, snapshot_type)
  where competition_id is not null and snapshot_type in ('opening','closing');

-- Competition scores (reproducible from snapshots)
create table if not exists public.competition_scores (
  id uuid primary key default gen_random_uuid(),
  competition_id uuid not null references public.competitions(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  squad_id uuid not null references public.squads(id),
  entry_id uuid references public.entries(id) on delete set null,
  total_score numeric not null default 0,
  rank int,
  scoring_version text not null default 'pct_change_v1',
  scored_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb,
  unique (competition_id, user_id)
);
create index if not exists competition_scores_competition_rank_idx on public.competition_scores (competition_id, rank);
alter table public.competition_scores enable row level security;
drop policy if exists "competition_scores_read_all" on public.competition_scores;
create policy "competition_scores_read_all" on public.competition_scores for select using (true);
drop policy if exists "competition_scores_service_write" on public.competition_scores;
create policy "competition_scores_service_write" on public.competition_scores for all
  using (auth.role() = 'service_role') with check (auth.role() = 'service_role');

create table if not exists public.competition_score_breakdown (
  id uuid primary key default gen_random_uuid(),
  competition_score_id uuid not null references public.competition_scores(id) on delete cascade,
  coin_id uuid not null references public.coins(id),
  is_captain boolean not null default false,
  start_price_usd numeric not null check (start_price_usd > 0),
  end_price_usd numeric not null check (end_price_usd > 0),
  start_snapshot_id uuid references public.price_snapshots(id) on delete set null,
  end_snapshot_id uuid references public.price_snapshots(id) on delete set null,
  pct_change numeric not null,
  base_points numeric not null,
  multiplier numeric not null default 1,
  points numeric not null,
  captured_start_at timestamptz not null,
  captured_end_at timestamptz not null,
  source text not null,
  scoring_version text not null default 'pct_change_v1',
  unique (competition_score_id, coin_id)
);
alter table public.competition_score_breakdown enable row level security;
drop policy if exists "competition_score_breakdown_read_all" on public.competition_score_breakdown;
create policy "competition_score_breakdown_read_all" on public.competition_score_breakdown for select using (true);
drop policy if exists "competition_score_breakdown_service_write" on public.competition_score_breakdown;
create policy "competition_score_breakdown_service_write" on public.competition_score_breakdown for all
  using (auth.role() = 'service_role') with check (auth.role() = 'service_role');

-- Points wallet (performance points, NOT USDC, NOT FP squad budget)
create table if not exists public.points_wallets (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  balance numeric not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.points_wallets enable row level security;
drop policy if exists "points_wallets_owner_select" on public.points_wallets;
create policy "points_wallets_owner_select" on public.points_wallets for select using (auth.uid() = user_id);
drop policy if exists "points_wallets_service_all" on public.points_wallets;
create policy "points_wallets_service_all" on public.points_wallets for all
  using (auth.role() = 'service_role') with check (auth.role() = 'service_role');

create table if not exists public.points_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  competition_id uuid references public.competitions(id) on delete set null,
  competition_score_id uuid references public.competition_scores(id) on delete set null,
  delta numeric not null,
  balance_after numeric not null,
  reason text not null check (reason in ('competition_score','competition_adjustment','admin_adjustment','reversal')),
  idempotency_key text not null unique,
  metadata jsonb not null default '{}'::jsonb,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index if not exists points_ledger_user_created_idx on public.points_ledger (user_id, created_at desc);
alter table public.points_ledger enable row level security;
drop policy if exists "points_ledger_owner_select" on public.points_ledger;
create policy "points_ledger_owner_select" on public.points_ledger for select using (auth.uid() = user_id);
drop policy if exists "points_ledger_service_all" on public.points_ledger;
create policy "points_ledger_service_all" on public.points_ledger for all
  using (auth.role() = 'service_role') with check (auth.role() = 'service_role');

-- Append-only guard for normal roles (service_role can still operate for controlled admin tooling)
create or replace function public.prevent_points_ledger_mutation()
returns trigger language plpgsql as $$
begin
  raise exception 'points_ledger is append-only; use reversal/adjustment entries';
end;
$$;
drop trigger if exists points_ledger_no_update on public.points_ledger;
create trigger points_ledger_no_update before update or delete on public.points_ledger
  for each row execute function public.prevent_points_ledger_mutation();

create or replace function public.ensure_points_wallet(p_user_id uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.points_wallets(user_id, balance) values (p_user_id, 0)
  on conflict (user_id) do nothing;
end;
$$;
revoke all on function public.ensure_points_wallet(uuid) from public, anon, authenticated;
grant execute on function public.ensure_points_wallet(uuid) to service_role;

-- Idempotent, atomic points application. SERVICE ROLE ONLY.
create or replace function public.apply_points_ledger_entry(
  p_user_id uuid,
  p_delta numeric,
  p_reason text,
  p_idempotency_key text,
  p_competition_id uuid default null,
  p_competition_score_id uuid default null,
  p_metadata jsonb default '{}'::jsonb,
  p_created_by uuid default null
) returns public.points_ledger
language plpgsql security definer set search_path = public as $$
declare
  v_wallet public.points_wallets%rowtype;
  v_existing public.points_ledger%rowtype;
  v_row public.points_ledger%rowtype;
  v_balance numeric;
  v_caller_role text := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
begin
  if v_caller_role <> 'service_role' then
    raise exception 'Not authorized';
  end if;
  -- Competition score credits/debits must reference both competition and score row.
  if p_reason = 'competition_score' and (p_competition_id is null or p_competition_score_id is null) then
    raise exception 'competition_score ledger entries require competition_id and competition_score_id';
  end if;
  if p_user_id is null then raise exception 'user_id is required'; end if;
  if p_idempotency_key is null or length(trim(p_idempotency_key)) = 0 then
    raise exception 'idempotency_key is required';
  end if;
  if p_reason not in ('competition_score','competition_adjustment','admin_adjustment','reversal') then
    raise exception 'Invalid points reason';
  end if;

  select * into v_existing from public.points_ledger where idempotency_key = p_idempotency_key;
  if found then
    return v_existing; -- idempotent replay
  end if;

  perform public.ensure_points_wallet(p_user_id);
  select * into v_wallet from public.points_wallets where user_id = p_user_id for update;
  v_balance := coalesce(v_wallet.balance, 0) + coalesce(p_delta, 0);

  insert into public.points_ledger(user_id, competition_id, competition_score_id, delta, balance_after, reason, idempotency_key, metadata, created_by)
  values (p_user_id, p_competition_id, p_competition_score_id, coalesce(p_delta,0), v_balance, p_reason, p_idempotency_key, coalesce(p_metadata,'{}'::jsonb), p_created_by)
  returning * into v_row;

  update public.points_wallets set balance = v_balance, updated_at = now() where user_id = p_user_id;
  return v_row;
end;
$$;
revoke all on function public.apply_points_ledger_entry(uuid,numeric,text,text,uuid,uuid,jsonb,uuid) from public, anon, authenticated;
grant execute on function public.apply_points_ledger_entry(uuid,numeric,text,text,uuid,uuid,jsonb,uuid) to service_role;

-- Replace save_draft_squad to support variable-size squads (keeps old signature name, changes behavior/return)
create or replace function public.save_draft_squad(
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

  select min_size, max_size, budget_fp into v_min_size, v_max_size, v_budget_fp from public.get_squad_config();
  v_coin_count := array_length(p_coin_ids, 1);
  select count(distinct c) into v_distinct_count from unnest(p_coin_ids) as c;
  if v_distinct_count <> v_coin_count then raise exception 'Duplicate coins are not allowed'; end if;
  if v_coin_count < v_min_size or v_coin_count > v_max_size then
    raise exception 'Squad size must be between % and % coins', v_min_size, v_max_size;
  end if;
  if not (p_captain_coin_id = any(p_coin_ids)) then
    raise exception 'Captain must be one of the selected coins';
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

revoke all on function public.save_draft_squad(uuid, text, uuid, uuid[]) from public;
revoke all on function public.save_draft_squad(uuid, text, uuid, uuid[]) from anon;
grant execute on function public.save_draft_squad(uuid, text, uuid, uuid[]) to authenticated;
grant execute on function public.save_draft_squad(uuid, text, uuid, uuid[]) to service_role;

-- get_my_draft_squad: variable-size (keeps JSONB shape, no fixed 5 assumption)
create or replace function public.get_my_draft_squad()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_squad public.squads%rowtype;
  v_result jsonb;
begin
  if v_uid is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;
  select * into v_squad
  from public.squads s
  where s.user_id = v_uid and s.competition_id is null and s.is_snapshot = false
  order by s.updated_at desc nulls last, s.created_at desc
  limit 1;
  if not found then return null; end if;

  select jsonb_build_object(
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
      select jsonb_agg(
        jsonb_build_object(
          'coinId', sc.coin_id,
          'category', sc.category,
          'fpPriceSnapshot', sc.fp_price_snapshot,
          'isCaptain', sc.is_captain
        ) order by sc.is_captain desc, sc.fp_price_snapshot desc, sc.coin_id
      )
      from public.squad_coins sc
      where sc.squad_id = v_squad.id
    ), '[]'::jsonb)
  ) into v_result;
  return v_result;
end;
$$;

revoke all on function public.get_my_draft_squad() from public;
revoke all on function public.get_my_draft_squad() from anon;
grant execute on function public.get_my_draft_squad() to authenticated;
grant execute on function public.get_my_draft_squad() to service_role;

commit;
