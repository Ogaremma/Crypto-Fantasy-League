-- Allow stale running jobs to be reclaimed (crash recovery) while preventing concurrent execution.
begin;

create or replace function public.claim_market_job(
  p_job_name text,
  p_job_key text,
  p_competition_id uuid default null,
  p_stale_after_seconds integer default 900
) returns table(job_id uuid, claimed boolean, job_status text, job_attempt_count integer)
language plpgsql security definer set search_path = public as $$
declare
  v_row public.market_job_runs%rowtype;
begin
  if coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    raise exception 'Not authorized';
  end if;

  insert into public.market_job_runs(job_name, job_key, status, competition_id, started_at, details)
  values (p_job_name, p_job_key, 'running', p_competition_id, now(), '{}'::jsonb)
  on conflict (job_key) do nothing
  returning * into v_row;

  if found then
    job_id := v_row.id; claimed := true; job_status := v_row.status; job_attempt_count := v_row.attempt_count; return next; return;
  end if;

  select * into v_row from public.market_job_runs where public.market_job_runs.job_key = p_job_key for update;
  if v_row.status = 'succeeded' then
    job_id := v_row.id; claimed := false; job_status := v_row.status; job_attempt_count := v_row.attempt_count; return next; return;
  end if;

  if v_row.status = 'running' and v_row.started_at > now() - make_interval(secs => greatest(60, coalesce(p_stale_after_seconds, 900))) then
    job_id := v_row.id; claimed := false; job_status := v_row.status; job_attempt_count := v_row.attempt_count; return next; return;
  end if;

  update public.market_job_runs
    set status = 'running',
        attempt_count = coalesce(v_row.attempt_count,1) + 1,
        error_message = null,
        started_at = now(),
        finished_at = null,
        updated_at = now(),
        competition_id = coalesce(p_competition_id, v_row.competition_id)
  where id = v_row.id
  returning * into v_row;

  job_id := v_row.id; claimed := true; job_status := v_row.status; job_attempt_count := v_row.attempt_count; return next; return;
end;
$$;
revoke all on function public.claim_market_job(text,text,uuid,integer) from public, anon, authenticated;
grant execute on function public.claim_market_job(text,text,uuid,integer) to service_role;

commit;
