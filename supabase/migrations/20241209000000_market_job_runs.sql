-- Job execution tracking for market-data/snapshot/scoring automation.
-- Local/dev migration only. Do NOT apply to hosted Supabase without approval.

begin;

create table if not exists public.market_job_runs (
  id uuid primary key default gen_random_uuid(),
  job_name text not null,
  job_key text not null unique,
  status text not null check (status in ('running','succeeded','failed','skipped')),
  competition_id uuid references public.competitions(id) on delete set null,
  attempt_count integer not null default 1,
  details jsonb not null default '{}'::jsonb,
  error_message text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists market_job_runs_job_name_started_idx on public.market_job_runs (job_name, started_at desc);
create index if not exists market_job_runs_competition_idx on public.market_job_runs (competition_id, started_at desc);

alter table public.market_job_runs enable row level security;
drop policy if exists "market_job_runs_service_only" on public.market_job_runs;
create policy "market_job_runs_service_only" on public.market_job_runs for all
  using (auth.role() = 'service_role') with check (auth.role() = 'service_role');

commit;
