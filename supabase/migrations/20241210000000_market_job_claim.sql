-- Atomic market job claim to prevent concurrent worker execution.
begin;

create or replace function public.claim_market_job(
  p_job_name text,
  p_job_key text,
  p_competition_id uuid default null
) returns table(id uuid, claimed boolean, status text, attempt_count integer)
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
    return query select v_row.id, true, v_row.status, v_row.attempt_count;
    return;
  end if;

  select * into v_row from public.market_job_runs where job_key = p_job_key for update;
  if v_row.status in ('succeeded','running') then
    return query select v_row.id, false, v_row.status, v_row.attempt_count;
    return;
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

  return query select v_row.id, true, v_row.status, v_row.attempt_count;
end;
$$;
revoke all on function public.claim_market_job(text,text,uuid) from public, anon, authenticated;
grant execute on function public.claim_market_job(text,text,uuid) to service_role;

commit;
