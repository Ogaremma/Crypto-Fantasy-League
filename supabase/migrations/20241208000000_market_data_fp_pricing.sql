-- Market data + FP pricing history / competition price locks
-- Local/dev migration only. Do NOT apply to hosted Supabase without approval.

begin;

alter table public.coins add column if not exists market_cap_usd numeric;
alter table public.coins add column if not exists volume_24h_usd numeric;
alter table public.coins add column if not exists price_change_24h_pct numeric;
alter table public.coins add column if not exists market_data_observed_at timestamptz;
alter table public.coins add column if not exists market_data_fetched_at timestamptz;
alter table public.coins add column if not exists fp_pricing_version text;
alter table public.coins add column if not exists fp_priced_at timestamptz;
alter table public.coins add column if not exists eligibility_status text not null default 'unknown';
alter table public.coins add column if not exists eligibility_reason text;

create table if not exists public.coin_fp_price_history (
  id uuid primary key default gen_random_uuid(),
  coin_id uuid not null references public.coins(id) on delete cascade,
  provider text not null,
  provider_asset_id text not null,
  market_cap_usd numeric not null check (market_cap_usd > 0),
  volume_24h_usd numeric,
  price_usd numeric,
  fp_price integer not null check (fp_price >= 1 and fp_price <= 700),
  fp_pricing_version text not null,
  pricing_config jsonb not null default '{}'::jsonb,
  observed_at timestamptz,
  fetched_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists coin_fp_price_history_coin_created_idx on public.coin_fp_price_history (coin_id, created_at desc);
alter table public.coin_fp_price_history enable row level security;
drop policy if exists "coin_fp_price_history_read_all" on public.coin_fp_price_history;
create policy "coin_fp_price_history_read_all" on public.coin_fp_price_history for select using (true);
drop policy if exists "coin_fp_price_history_service_write" on public.coin_fp_price_history;
create policy "coin_fp_price_history_service_write" on public.coin_fp_price_history for all
  using (auth.role() = 'service_role') with check (auth.role() = 'service_role');

alter table public.competitions add column if not exists fp_pricing_version text;
alter table public.competitions add column if not exists fp_prices_locked_at timestamptz;

create table if not exists public.competition_coin_prices (
  competition_id uuid not null references public.competitions(id) on delete cascade,
  coin_id uuid not null references public.coins(id) on delete cascade,
  fp_price integer not null check (fp_price >= 1 and fp_price <= 700),
  fp_pricing_version text not null,
  market_cap_usd numeric,
  source text not null default 'market_data',
  locked_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb,
  primary key (competition_id, coin_id)
);
alter table public.competition_coin_prices enable row level security;
drop policy if exists "competition_coin_prices_read_all" on public.competition_coin_prices;
create policy "competition_coin_prices_read_all" on public.competition_coin_prices for select using (true);
drop policy if exists "competition_coin_prices_service_write" on public.competition_coin_prices;
create policy "competition_coin_prices_service_write" on public.competition_coin_prices for all
  using (auth.role() = 'service_role') with check (auth.role() = 'service_role');

-- Lock prices for a competition from current coin catalogue. Idempotent: does not overwrite existing locks.
create or replace function public.lock_competition_coin_prices(p_competition_id uuid)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_count integer := 0;
  v_now timestamptz := now();
  v_version text;
begin
  if coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Not authorized';
  end if;
  if p_competition_id is null then raise exception 'competition_id is required'; end if;

  select fp_pricing_version into v_version from public.competitions where id = p_competition_id;
  v_version := coalesce(v_version, 'mcap_log_v1');

  insert into public.competition_coin_prices (competition_id, coin_id, fp_price, fp_pricing_version, market_cap_usd, source, locked_at, metadata)
  select p_competition_id, c.id, c.fp_price, coalesce(c.fp_pricing_version, v_version), c.market_cap_usd, 'catalogue_lock', v_now,
    jsonb_build_object('provider', c.price_provider, 'providerAssetId', coalesce(c.price_provider_id, c.coingecko_id), 'lockedAt', v_now)
  from public.coins c
  where c.is_active = true and c.fp_price is not null
  on conflict (competition_id, coin_id) do nothing;

  get diagnostics v_count = row_count;

  update public.competitions
  set fp_pricing_version = coalesce(fp_pricing_version, v_version),
      fp_prices_locked_at = coalesce(fp_prices_locked_at, v_now),
      updated_at = v_now
  where id = p_competition_id;

  return v_count;
end;
$$;
revoke all on function public.lock_competition_coin_prices(uuid) from public, anon, authenticated;
grant execute on function public.lock_competition_coin_prices(uuid) to service_role;

commit;
