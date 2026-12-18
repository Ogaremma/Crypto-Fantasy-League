-- LOCAL Docker Supabase only. Reversible fixtures: every change is rolled back.
-- docker exec -i supabase_db_crypto-fantasy-league psql -U postgres -d postgres -v ON_ERROR_STOP=1 < supabase/tests/recovery_release.sql
BEGIN;
CREATE FUNCTION pg_temp.expect_error(statement TEXT, expected_state TEXT) RETURNS VOID LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE statement;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = expected_state THEN RETURN; END IF;
    RAISE;
  END;
  RAISE EXCEPTION 'Expected SQLSTATE % for %', expected_state, statement;
END $$;

-- Simulate an entry write failure after posting the stake. The enclosing test
-- rolls back this trigger along with all fixture data.
CREATE FUNCTION pg_temp.fail_paid_entry_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('recovery.reject_entry_update',true)='on' THEN
    RAISE EXCEPTION 'Simulated entry write failure' USING ERRCODE='P1001';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER test_paid_entry_update BEFORE UPDATE OF tx_hash ON public.entries
  FOR EACH ROW EXECUTE FUNCTION pg_temp.fail_paid_entry_update();

DO $$
DECLARE
  uid UUID;
  other_uid UUID;
  ids UUID[];
  draft UUID;
  comp UUID := gen_random_uuid();
  reset_comp UUID := gen_random_uuid();
  paid_comp UUID := gen_random_uuid();
  paid_squad UUID := gen_random_uuid();
  paid_tx TEXT := '0x'||repeat('bc',32);
  confirm_sql TEXT;
  res JSONB;
  snapshot UUID;
  total INT;
  before_balance BIGINT;
  before_fee BIGINT;
  journal UUID;
  withdrawal UUID;
  released UUID;
  tx TEXT := '0x' || repeat('ab',32);
  usdc TEXT := '0x036cbd53842c5426634e7929541ec2318f3dcf7e';
  addr TEXT := '0x2222222222222222222222222222222222222222';
  escrow TEXT := '0x1111111111111111111111111111111111111111';
BEGIN
  SELECT id INTO uid FROM public.profiles ORDER BY created_at,id LIMIT 1;
  SELECT id INTO other_uid FROM public.profiles ORDER BY created_at,id LIMIT 1 OFFSET 1;
  IF uid IS NULL OR other_uid IS NULL THEN RAISE EXCEPTION 'Requires two local profiles'; END IF;
  IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname IN ('ensure_fp_wallet','admin_award_fp','apply_fp_ledger_entry','get_my_fp_wallet')) THEN
    RAISE EXCEPTION 'Retired spendable FP functions remain';
  END IF;

  DELETE FROM public.squads WHERE user_id=uid AND competition_id IS NULL AND is_snapshot=false;
  WITH inserted AS (
    INSERT INTO public.coins(symbol,name,category,coingecko_id,fp_price,tier,game_rank,is_active,is_test,fp_pricing_version)
    SELECT 'VERIFY'||i, 'Release asset '||i, 'L1'::public.coin_category, 'release-'||gen_random_uuid(),
      125-10*i, i, CASE i WHEN 1 THEN 10 WHEN 2 THEN 20 WHEN 3 THEN 40 WHEN 4 THEN 70 ELSE 100 END,
      true,false,'tier_rank_v1' FROM generate_series(1,5) i
    RETURNING id,tier
  ) SELECT array_agg(id ORDER BY tier) INTO ids FROM inserted;
  total := public.assert_five_tier_team(ids,ids[1]);
  IF total <> 475 THEN RAISE EXCEPTION 'Expected 475 salary'; END IF;
  PERFORM pg_temp.expect_error(format('SELECT public.assert_five_tier_team(%L::uuid[],%L::uuid)',ids[1:4],ids[1]),'22023');
  PERFORM pg_temp.expect_error(format('SELECT public.assert_five_tier_team(%L::uuid[],%L::uuid)',ids,gen_random_uuid()),'22023');
  UPDATE public.coins SET fp_price=fp_price+10 WHERE id=ANY(ids);
  PERFORM pg_temp.expect_error(format('SELECT public.assert_five_tier_team(%L::uuid[],%L::uuid)',ids,ids[1]),'22023');
  UPDATE public.coins SET fp_price=fp_price-10 WHERE id=ANY(ids);
  UPDATE public.coins SET tier=1 WHERE id=ids[2];
  PERFORM pg_temp.expect_error(format('SELECT public.assert_five_tier_team(%L::uuid[],%L::uuid)',ids,ids[1]),'22023');
  UPDATE public.coins SET tier=2 WHERE id=ids[2];
  UPDATE public.coins SET symbol='USDC' WHERE id=ids[5];
  PERFORM pg_temp.expect_error(format('SELECT public.assert_five_tier_team(%L::uuid[],%L::uuid)',ids,ids[1]),'22023');
  UPDATE public.coins SET symbol='VERIFY5' WHERE id=ids[5];
  RAISE NOTICE 'PASS five-tier positive/size/captain/budget/duplicate-tier/stablecoin checks';

  PERFORM set_config('request.jwt.claim.sub',uid::text,true);
  PERFORM set_config('request.jwt.claim.role','authenticated',true);
  SELECT squad_id INTO draft FROM public.save_draft_squad(NULL,'Release team',ids[1],ids);
  PERFORM * FROM public.save_draft_squad(draft,'Updated team',ids[5],ids);
  INSERT INTO public.competitions(id,name,frequency,status,entry_fee,max_participants,registration_opens_at,registration_closes_at,competition_starts_at,competition_ends_at,is_published,squad_persistence)
  SELECT c,'Recovery verification','daily','registration_open',CASE WHEN c=paid_comp THEN 1000000 ELSE 0 END,50,
    now()-interval '1 hour',now()+interval '2 hours',now()+interval '3 hours',now()+interval '27 hours',true,
    CASE WHEN c=reset_comp THEN 'reset' ELSE 'persist' END FROM unnest(ARRAY[comp,reset_comp,paid_comp]) c;
  UPDATE public.profiles SET keep_squad_between_competitions=true WHERE id=uid;
  res := public.join_competition(comp);
  snapshot := (res->>'squadId')::uuid;
  IF (res->>'draftReset')::boolean OR (SELECT count(*) FROM public.squad_coins WHERE squad_id=snapshot AND tier IS NOT NULL AND role='starter')<>5 THEN RAISE EXCEPTION 'Invalid join snapshot'; END IF;
  IF NOT EXISTS(SELECT 1 FROM public.notifications WHERE user_id=uid AND metadata->>'entryId'=res->>'entryId') THEN RAISE EXCEPTION 'Missing join notification'; END IF;
  IF NOT (public.join_competition(comp)->>'alreadyJoined')::boolean THEN RAISE EXCEPTION 'Join not idempotent'; END IF;
  PERFORM pg_temp.expect_error(format('SELECT * FROM public.save_draft_squad(%L::uuid,NULL,%L::uuid,%L::uuid[])',snapshot,ids[1],ids),'42501');
  PERFORM pg_temp.expect_error(format('SELECT public.join_competition(%L::uuid)',paid_comp),'22023');
  res := public.leave_competition(comp);
  IF NOT (res->>'left')::boolean OR (SELECT current_participants FROM public.competitions WHERE id=comp)<>0 THEN RAISE EXCEPTION 'Leave failed'; END IF;
  PERFORM pg_temp.expect_error(format('SELECT public.leave_competition(%L::uuid)',comp),'P0002');
  res := public.join_competition(reset_comp);
  IF NOT (res->>'draftReset')::boolean OR EXISTS(SELECT 1 FROM public.squad_coins WHERE squad_id=draft) THEN RAISE EXCEPTION 'Competition reset failed'; END IF;
  PERFORM * FROM public.save_draft_squad(draft,'Rank shift',ids[1],ids);
  UPDATE public.coins SET tier=NULL,game_rank=NULL WHERE id=ids[5];
  PERFORM pg_temp.expect_error(format('SELECT public.join_competition(%L::uuid)',comp),'22023');
  IF NOT EXISTS(SELECT 1 FROM public.squad_coins WHERE squad_id=(res->>'squadId')::uuid AND coin_id=ids[5] AND tier=5) THEN RAISE EXCEPTION 'Locked snapshot changed'; END IF;
  UPDATE public.coins SET tier=5,game_rank=100 WHERE id=ids[5];
  UPDATE public.profiles SET keep_squad_between_competitions=false WHERE id=uid;
  res := public.join_competition(comp);
  IF NOT (res->>'draftReset')::boolean THEN RAISE EXCEPTION 'User reset preference ignored'; END IF;
  RAISE NOTICE 'PASS draft save/update, join/replay, snapshots, notifications, leave, both reset modes, ranking changes';

  PERFORM set_config('request.jwt.claim.role','service_role',true);
  PERFORM public.lock_competition_coin_prices(comp);
  IF NOT EXISTS(SELECT 1 FROM public.competition_coin_prices WHERE competition_id=comp AND coin_id=ids[1] AND tier=1 AND game_rank=10 AND fp_pricing_version='tier_rank_v1') THEN RAISE EXCEPTION 'Price lock missing tier'; END IF;
  IF public.lock_competition_coin_prices(comp)<>0 THEN RAISE EXCEPTION 'Price lock not idempotent'; END IF;
  journal := public.credit_verified_usdc_deposit(84532,usdc,tx,0,1000001,escrow,addr,uid,100000000,12);
  IF public.credit_verified_usdc_deposit(84532,usdc,tx,0,1000001,escrow,addr,uid,100000000,12)<>journal THEN RAISE EXCEPTION 'Deposit not idempotent'; END IF;
  PERFORM pg_temp.expect_error(format('SELECT public.credit_verified_usdc_deposit(8453,%L,%L,0,1000001,%L,%L,%L::uuid,100,12)',usdc,tx,escrow,addr,uid),'22023');
  PERFORM pg_temp.expect_error(format('SELECT public.credit_verified_usdc_deposit(84532,%L,%L,1,1000001,%L,%L,%L::uuid,100,11)',usdc,tx,escrow,addr,uid),'22023');
  SELECT balance_base_units INTO before_balance FROM public.usdc_accounts WHERE account_type='user_available' AND owner_user_id=uid;
  PERFORM pg_temp.expect_error(format('SELECT public.request_usdc_withdrawal(%L::uuid,%L,1000000,false,%L)',uid,addr,'release-mfa-denied'),'42501');
  withdrawal := public.request_usdc_withdrawal(uid,addr,25000000,true,'release-reservation-test');
  IF (SELECT status FROM public.usdc_withdrawals WHERE id=withdrawal)<>'signing_disabled' THEN RAISE EXCEPTION 'Signing unexpectedly enabled'; END IF;
  released := public.release_usdc_withdrawal_reservation(withdrawal,'Cancelled by user');
  IF public.release_usdc_withdrawal_reservation(withdrawal,'Replay')<>released OR (SELECT balance_base_units FROM public.usdc_accounts WHERE account_type='user_available' AND owner_user_id=uid)<>before_balance THEN RAISE EXCEPTION 'Withdrawal release not exact/idempotent'; END IF;
  SELECT coalesce(max(balance_base_units),0) INTO before_fee FROM public.usdc_accounts WHERE account_type='platform_fee_treasury';
  UPDATE public.competitions SET escrow_competition_id=987654321,entry_fee=20000000 WHERE id=paid_comp;
  INSERT INTO public.wallet_accounts(user_id,provider,address,status,chain_id) VALUES(uid,'local_fixture',addr,'ready',84532)
    ON CONFLICT(user_id) DO UPDATE SET address=excluded.address,status='ready',chain_id=84532;
  INSERT INTO public.squads(id,user_id,competition_id,is_snapshot,captain_coin_id,total_fp) VALUES(paid_squad,uid,paid_comp,true,ids[1],475);
  INSERT INTO public.entries(user_id,competition_id,squad_id,entry_stake,status) VALUES(uid,paid_comp,paid_squad,0,'pending');
  confirm_sql := format('SELECT public.confirm_verified_paid_entry(%L,%L,987654321,%L,%L,20000000,%L,%L,1)',uid,paid_comp,addr,paid_squad,escrow,paid_tx);
  PERFORM pg_temp.expect_error(confirm_sql,'P0001');
  PERFORM public.reserve_usdc_competition_entry(uid,paid_comp,20000000,5000000,50000000,'release-entry-reserve');
  PERFORM pg_temp.expect_error(replace(confirm_sql,paid_squad::text,gen_random_uuid()::text),'P0001');
  PERFORM pg_temp.expect_error(replace(confirm_sql,addr,escrow),'P0001');
  PERFORM pg_temp.expect_error(replace(confirm_sql,',20000000,',',19000000,'),'P0001');
  PERFORM set_config('recovery.reject_entry_update','on',true);
  PERFORM pg_temp.expect_error(confirm_sql,'P1001');
  PERFORM set_config('recovery.reject_entry_update','off',true);
  IF EXISTS (SELECT 1 FROM public.usdc_journal_entries WHERE competition_id=paid_comp AND entry_type='competition_pool_transfer')
    OR EXISTS (SELECT 1 FROM public.escrow_transactions WHERE competition_id=paid_comp)
    OR NOT EXISTS (SELECT 1 FROM public.entries WHERE squad_id=paid_squad AND status='pending' AND tx_hash IS NULL) THEN
    RAISE EXCEPTION 'Rejected receipt left partial entry records';
  END IF;
  UPDATE public.competitions SET status='registration_closed' WHERE id=paid_comp;
  EXECUTE confirm_sql INTO journal;
  IF journal IS NULL OR public.confirm_verified_paid_entry(uid,paid_comp,987654321,addr,paid_squad,20000000,escrow,paid_tx,1) IS DISTINCT FROM journal
    OR NOT EXISTS (SELECT 1 FROM public.entries WHERE squad_id=paid_squad AND status='confirmed' AND entry_stake=20000000 AND tx_hash=paid_tx) THEN
    RAISE EXCEPTION 'Paid entry confirmation or replay failed';
  END IF;
  PERFORM pg_temp.expect_error(replace(confirm_sql,paid_tx,tx),'P0001');
  RAISE NOTICE 'PASS paid entry reservation, locked squad, wallet, stake, rollback, replay and conflicting hash';
  PERFORM public.record_usdc_admin_prize_contribution(other_uid,paid_comp,40000000,addr,escrow,'0x'||repeat('cd',32),'release-admin-fund');
  IF (SELECT balance_base_units FROM public.usdc_accounts WHERE account_type='platform_fee_treasury')<>before_fee+3000000 THEN RAISE EXCEPTION '5 percent gross fee mismatch'; END IF;
  PERFORM public.refund_usdc_competition_entry(uid,paid_comp,20000000,true,'0x'||repeat('de',32),'release-entry-refund');
  PERFORM public.refund_usdc_admin_prize_contribution(other_uid,paid_comp,40000000,'0x'||repeat('ef',32),'release-admin-refund');
  IF (SELECT balance_base_units FROM public.usdc_accounts WHERE account_type='platform_fee_treasury')<>before_fee OR (SELECT balance_base_units FROM public.usdc_accounts WHERE account_type='user_available' AND owner_user_id=uid)<>before_balance THEN RAISE EXCEPTION 'Gross refund mismatch'; END IF;
  PERFORM pg_temp.expect_error(format('UPDATE public.usdc_journal_entries SET entry_type=%L WHERE id=%L::uuid','platform_fee',journal),'P0001');
  IF EXISTS(SELECT 1 FROM public.usdc_ledger_lines l JOIN public.usdc_journal_entries j ON j.id=l.journal_entry_id WHERE j.idempotency_key LIKE 'release-%' GROUP BY l.journal_entry_id HAVING sum(CASE direction WHEN 'debit' THEN amount_base_units ELSE -amount_base_units END)<>0) THEN RAISE EXCEPTION 'Unbalanced journal'; END IF;
  RAISE NOTICE 'PASS price locks, deposit rejection/replay, withdrawal reservation/release, balanced journals, 5 percent funding, full refunds';
END $$;

DO $$
DECLARE intent UUID := gen_random_uuid(); claimed public.chain_tx_intents%ROWTYPE; count_claimed INT;
BEGIN
  PERFORM set_config('request.jwt.claim.role','service_role',true);
  INSERT INTO public.chain_tx_intents(id,idempotency_key,kind,chain_id,signer_ref_kind,signer_role,requested_by_role,to_address,expected_contract_address,function_name,args_json,payload_hash,created_at)
    VALUES(intent,'release-lease-'||intent,'escrow_cancel_competition',84532,'platform_escrow_admin','COMPETITION_ADMIN_ROLE','admin',
      '0x1111111111111111111111111111111111111111','0x1111111111111111111111111111111111111111','cancelCompetition','["1"]','0x'||repeat('ab',32),'1900-01-01');
  SELECT * INTO claimed FROM public.claim_chain_tx_intents('release-worker-a',1,60);
  IF claimed.id IS DISTINCT FROM intent THEN RAISE EXCEPTION 'Fixture was not claimed'; END IF;
  SELECT count(*) INTO count_claimed FROM public.claim_chain_tx_intents('release-worker-b',50,60) WHERE id=intent;
  IF count_claimed<>0 THEN RAISE EXCEPTION 'Second worker acquired live lease'; END IF;
  PERFORM pg_temp.expect_error(format('SELECT public.mark_chain_tx_intent_processing(%L::uuid,%L,60)',intent,'wrong-worker'),'40001');
  PERFORM public.mark_chain_tx_intent_processing(intent,'release-worker-a',60);
  UPDATE public.chain_tx_intents SET lease_expires_at=now()-interval '1 minute' WHERE id=intent;
  SELECT * INTO claimed FROM public.claim_chain_tx_intents('release-worker-b',1,60);
  IF claimed.id IS DISTINCT FROM intent OR claimed.claimed_by<>'release-worker-b' THEN RAISE EXCEPTION 'Expired lease recovery failed'; END IF;
  RAISE NOTICE 'PASS actual SQL worker claim exclusion, ownership rejection, processing, expired lease recovery';
END $$;

SET LOCAL ROLE anon;
DO $$ BEGIN
  IF has_function_privilege('anon','public.confirm_verified_paid_entry(uuid,uuid,bigint,text,uuid,bigint,text,text,integer)','EXECUTE')
    OR has_function_privilege('authenticated','public.confirm_verified_paid_entry(uuid,uuid,bigint,text,uuid,bigint,text,text,integer)','EXECUTE') THEN
    RAISE EXCEPTION 'Paid receipt confirmation must be service-only';
  END IF;
  BEGIN PERFORM public.join_competition(gen_random_uuid()); RAISE EXCEPTION 'anon join allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN PERFORM public.request_usdc_withdrawal(gen_random_uuid(),'0x1111111111111111111111111111111111111111',100,true,'denied'); RAISE EXCEPTION 'anon withdrawal allowed'; EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS anon RPC authorization denial';
END $$;
RESET ROLE;
ROLLBACK;
