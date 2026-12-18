-- Local-only integration test for 20261211000005_prize_credit_and_winner_modes.sql
-- Runs entirely inside a transaction and ROLLBACKs, leaving no data behind.
-- Usage:
--   docker exec -i supabase_db_crypto-fantasy-league psql -U postgres -d postgres \
--     -v ON_ERROR_STOP=1 -f - < supabase/tests/prize_credit_exactly_once.sql

BEGIN;

DO $$
DECLARE
  v_comp UUID;
  v_user1 UUID;
  v_user2 UUID;
  v_other UUID;
  v_user4 UUID;
  v_claim1 UUID;
  v_claim2 UUID;
  v_claim3 UUID;
  v_claim4 UUID;
  v_addr1 TEXT;
  v_addr2 TEXT;
  v_addr3 TEXT;
  v_addr4 TEXT;
  v_tx1 TEXT;
  v_tx2 TEXT;
  v_tx3 TEXT;
  v_tx4 TEXT;
  v_key1 TEXT := 'test-prize-exactly-once-key-1';
  v_key1b TEXT := 'test-prize-exactly-once-key-1b';
  v_key2 TEXT := 'test-prize-exactly-once-key-2';
  v_key3 TEXT := 'test-prize-exactly-once-key-3';
  v_key4 TEXT := 'test-prize-exactly-once-key-4';
  v_journal UUID;
  v_journal2 UUID;
  v_res JSONB;
  v_balance_before BIGINT;
  v_balance_after BIGINT;
  v_count INT;
  v_approval_comp UUID;
BEGIN
  v_comp := gen_random_uuid();
  v_user1 := gen_random_uuid(); v_user2 := gen_random_uuid();
  v_other := gen_random_uuid(); v_user4 := gen_random_uuid();
  INSERT INTO auth.users(id,email,raw_user_meta_data)
    SELECT u, 'release-prize-' || u || '@example.test', '{}'::jsonb
    FROM unnest(ARRAY[v_user1,v_user2,v_other,v_user4]) u;
  INSERT INTO public.competitions(id,name,frequency,status,entry_fee,max_participants,
    registration_opens_at,registration_closes_at,competition_starts_at,competition_ends_at,is_test)
  VALUES(v_comp,'Isolated release prize fixture','daily','completed',0,4,
    now()-interval '4 days',now()-interval '3 days',now()-interval '2 days',now()-interval '1 day',true);
  PERFORM set_config('release_gate.prize_competition',v_comp::text,true);

  v_addr1 := '0x' || left(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), 40);
  v_addr2 := '0x' || left(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), 40);
  v_addr3 := '0x' || left(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), 40);
  v_addr4 := '0x' || left(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), 40);
  v_tx1 := '0x' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  v_tx2 := '0x' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  v_tx3 := '0x' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
  v_tx4 := '0x' || replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');

  SELECT coalesce(balance_base_units, 0) INTO v_balance_before
  FROM public.usdc_accounts
  WHERE account_type = 'user_available' AND owner_user_id = v_user1;
  v_balance_before := coalesce(v_balance_before, 0);

  INSERT INTO public.competition_prize_claims
    (competition_id, user_id, winner_address, amount_base_units, status)
  VALUES (v_comp, v_user1, v_addr1, 1000000, 'claimable')
  RETURNING id INTO v_claim1;

  v_res := public.verify_and_credit_competition_prize(
    v_comp, v_addr1, v_user1, 1000000, v_tx1, 7, v_key1
  );
  IF v_res->>'status' <> 'credited' THEN
    RAISE EXCEPTION 'First credit expected credited, got %', v_res;
  END IF;
  v_journal := (v_res->>'journalEntryId')::UUID;

  SELECT coalesce(balance_base_units, 0) INTO v_balance_after
  FROM public.usdc_accounts
  WHERE account_type = 'user_available' AND owner_user_id = v_user1;
  IF coalesce(v_balance_after, 0) <> v_balance_before + 1000000 THEN
    RAISE EXCEPTION 'Balance not credited exactly once: before %, after %', v_balance_before, v_balance_after;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.competition_prize_claims
    WHERE id = v_claim1 AND status = 'claimed' AND credit_status = 'credited'
      AND credit_journal_entry_id = v_journal AND claimed_at IS NOT NULL AND credited_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'Claim was not atomically marked claimed+credited';
  END IF;

  SELECT count(*) INTO v_count FROM public.usdc_journal_entries WHERE idempotency_key = v_key1;
  IF v_count <> 1 THEN RAISE EXCEPTION 'Expected 1 journal for key1, got %', v_count; END IF;

  -- Replay same key: no new journal, no new balance.
  v_res := public.verify_and_credit_competition_prize(
    v_comp, v_addr1, v_user1, 1000000, v_tx1, 7, v_key1
  );
  IF v_res->>'status' <> 'already_credited' THEN
    RAISE EXCEPTION 'Replay expected already_credited, got %', v_res;
  END IF;
  IF (v_res->>'journalEntryId')::UUID <> v_journal THEN
    RAISE EXCEPTION 'Replay returned a different journal id';
  END IF;

  -- Replay with a different key after the claim is credited: still no double credit.
  v_res := public.verify_and_credit_competition_prize(
    v_comp, v_addr1, v_user1, 1000000, v_tx1, 7, v_key1b
  );
  IF v_res->>'status' <> 'already_credited' THEN
    RAISE EXCEPTION 'Claim-level replay expected already_credited, got %', v_res;
  END IF;

  SELECT coalesce(balance_base_units, 0) INTO v_balance_after
  FROM public.usdc_accounts
  WHERE account_type = 'user_available' AND owner_user_id = v_user1;
  IF coalesce(v_balance_after, 0) <> v_balance_before + 1000000 THEN
    RAISE EXCEPTION 'Replay changed balance: %', v_balance_after;
  END IF;
  SELECT count(*) INTO v_count FROM public.usdc_journal_entries WHERE idempotency_key IN (v_key1, v_key1b);
  IF v_count <> 1 THEN RAISE EXCEPTION 'Replay created an extra journal, count %', v_count; END IF;

  -- Failed credit marker is retryable.
  INSERT INTO public.competition_prize_claims
    (competition_id, user_id, winner_address, amount_base_units, status)
  VALUES (v_comp, v_user2, v_addr2, 500000, 'claimable')
  RETURNING id INTO v_claim2;

  PERFORM public.record_competition_prize_credit_failure(v_claim2, 'simulated ledger failure');
  IF NOT EXISTS (
    SELECT 1 FROM public.competition_prize_claims
    WHERE id = v_claim2 AND credit_status = 'failed' AND credit_error = 'simulated ledger failure'
  ) THEN
    RAISE EXCEPTION 'Failure recorder did not mark the claim failed';
  END IF;

  v_res := public.verify_and_credit_competition_prize(
    v_comp, v_addr2, v_user2, 500000, v_tx2, 8, v_key2
  );
  IF v_res->>'status' <> 'credited' THEN
    RAISE EXCEPTION 'Retry after failure expected credited, got %', v_res;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.competition_prize_claims
    WHERE id = v_claim2 AND status = 'claimed' AND credit_status = 'credited' AND credit_error IS NULL
  ) THEN
    RAISE EXCEPTION 'Retry did not clear failure and mark credited';
  END IF;

  -- Underpayment is rejected and leaves the claim untouched.
  INSERT INTO public.competition_prize_claims
    (competition_id, user_id, winner_address, amount_base_units, status)
  VALUES (v_comp, v_other, v_addr3, 1000000, 'claimable')
  RETURNING id INTO v_claim3;
  BEGIN
    PERFORM public.verify_and_credit_competition_prize(
      v_comp, v_addr3, v_other, 999999, v_tx3, 9, v_key3
    );
    RAISE EXCEPTION 'Underpayment was not rejected';
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> '22023' THEN RAISE; END IF;
  END;
  IF NOT EXISTS (
    SELECT 1 FROM public.competition_prize_claims
    WHERE id = v_claim3 AND status = 'claimable' AND credit_status = 'not_credited'
      AND claim_tx_hash IS NULL
  ) THEN
    RAISE EXCEPTION 'Rejected underpayment mutated the claim';
  END IF;

  -- Wrong user is rejected.
  INSERT INTO public.competition_prize_claims
    (competition_id, user_id, winner_address, amount_base_units, status)
  VALUES (v_comp, v_user4, v_addr4, 250000, 'claimable')
  RETURNING id INTO v_claim4;
  BEGIN
    PERFORM public.verify_and_credit_competition_prize(
      v_comp, v_addr4, v_user1, 250000, v_tx4, 10, v_key4
    );
    RAISE EXCEPTION 'Wrong-user credit was not rejected';
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE <> '42501' THEN RAISE; END IF;
  END;

  -- Approvals: one approved (publicly visible) and one revoked (hidden).
  v_approval_comp := v_comp;
  INSERT INTO public.competition_winner_approvals
    (competition_id, approval_batch_id, user_id, winner_address, rank, amount_base_units, status, approved_by)
  VALUES
    (v_approval_comp, gen_random_uuid(), v_user1, v_addr1, 1, 1000000, 'approved', v_other),
    (v_approval_comp, gen_random_uuid(), v_user2, v_addr2, 2, 500000, 'revoked', v_other);

  RAISE NOTICE 'prize-credit DB integration assertions passed';
END $$;

-- RLS: anon sees only approved approval rows.
SET LOCAL ROLE anon;
DO $$
DECLARE
  v_count INT;
BEGIN
  SELECT count(*) INTO v_count FROM public.competition_winner_approvals
    WHERE competition_id = current_setting('release_gate.prize_competition')::uuid;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'RLS expected anon to see 1 approved row, saw %', v_count;
  END IF;
  IF has_column_privilege('anon','public.competition_winner_approvals','approval_note','SELECT')
    OR has_table_privilege('authenticated','public.competition_approval_batches','SELECT')
    OR has_table_privilege('service_role','public.competition_approval_batches','UPDATE') THEN
    RAISE EXCEPTION 'Approval snapshot or approval note privileges are too broad';
  END IF;
  RAISE NOTICE 'approvals RLS public-read assertion passed';
END $$;

-- RPC execute is denied to anon at the privilege layer.
DO $$
BEGIN
  BEGIN
    PERFORM public.verify_and_credit_competition_prize(
      gen_random_uuid(), '0x0000000000000000000000000000000000000000', gen_random_uuid(),
      1, '0x0000000000000000000000000000000000000000000000000000000000000000', 0,
      'anon-denied-test'
    );
    RAISE EXCEPTION 'Anon was able to execute verify_and_credit_competition_prize';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  RAISE NOTICE 'anon RPC privilege denial assertion passed';
END $$;
RESET ROLE;

ROLLBACK;
