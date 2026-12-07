-- Make points ledger application safe under concurrent same-idempotency requests.
begin;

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

  -- Serialize same idempotency key to avoid unique-violation races.
  perform pg_advisory_xact_lock(hashtext(p_idempotency_key));

  select * into v_existing from public.points_ledger where idempotency_key = p_idempotency_key;
  if found then
    return v_existing;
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

commit;
