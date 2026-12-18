BEGIN;

ALTER TABLE public.competitions ALTER COLUMN winner_selection_mode SET DEFAULT 'admin_selected';

CREATE TABLE public.competition_approval_batches (
  batch_id uuid PRIMARY KEY,
  competition_id uuid NOT NULL REFERENCES public.competitions(id),
  approved_by uuid NOT NULL REFERENCES public.profiles(id),
  approved_at timestamptz NOT NULL DEFAULT now(),
  snapshot jsonb NOT NULL,
  winners jsonb NOT NULL
);
CREATE TABLE public.competition_settlement_seals (
  competition_id uuid PRIMARY KEY REFERENCES public.competitions(id),
  batch_id uuid UNIQUE NOT NULL REFERENCES public.competition_approval_batches(batch_id),
  result_hash text NOT NULL CHECK (result_hash ~ '^0x[0-9a-f]{64}$'),
  sealed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.competition_approval_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.competition_settlement_seals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.competition_approval_batches, public.competition_settlement_seals,
  public.competition_winner_approvals FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.competition_approval_batches, public.competition_settlement_seals,
  public.competition_winner_approvals TO service_role;
GRANT SELECT (competition_id,user_id,rank,amount_base_units,status) ON public.competition_winner_approvals TO anon,authenticated;

-- Capture the funding receipts and the full ranked field so even changes with the
-- same net prize pool require a new approval. Ordered arrays make comparison exact.
CREATE FUNCTION public.ranked_approval_snapshot(p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT jsonb_build_object(
    'scoringVersion', c.scoring_version, 'escrow', c.escrow_competition_id,
    'entries', (SELECT count(*) FROM entries WHERE competition_id=c.id AND status='confirmed'),
    'scores', (SELECT count(*) FROM competition_scores WHERE competition_id=c.id),
    'ranking', (SELECT jsonb_agg(jsonb_build_object('userId',s.user_id,'entry',e.id,
        'walletAddress',lower(w.address),'rank',s.rank,'score',s.total_score,'stake',e.entry_stake)
        ORDER BY s.rank,s.user_id)
      FROM competition_scores s JOIN entries e ON e.id=s.entry_id AND e.user_id=s.user_id
        AND e.competition_id=s.competition_id AND e.status='confirmed'
      JOIN wallet_accounts w ON w.user_id=s.user_id AND w.status='ready' AND w.chain_id=84532
      WHERE s.competition_id=c.id),
    'funding', (SELECT jsonb_agg(jsonb_build_object('tx',tx_hash,'log',log_index,'amount',amount_base_units,
        'chain',chain_id,'contract',contract_address,'admin',admin_wallet_address,'confirmed',confirmations>=12)
        ORDER BY tx_hash,log_index) FROM competition_admin_contributions
        WHERE competition_id=c.id AND verification_status='verified_onchain')
  ) FROM competitions c WHERE c.id=p_id;
$$;
REVOKE ALL ON FUNCTION public.ranked_approval_snapshot(uuid) FROM PUBLIC, anon, authenticated, service_role;

-- Keep the previous atomic revocation/insert implementation private.
ALTER FUNCTION public.replace_competition_winner_approvals(uuid,uuid,uuid,text,jsonb) RENAME TO write_ranked_approval_rows;
REVOKE ALL ON FUNCTION public.write_ranked_approval_rows(uuid,uuid,uuid,text,jsonb) FROM PUBLIC, anon, authenticated, service_role;
CREATE FUNCTION public.replace_competition_winner_approvals(
  p_competition_id uuid,p_batch_id uuid,p_approved_by uuid,p_note text,p_winners jsonb
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE snap jsonb; n int; cap int; gross numeric; paid numeric := 0; previous numeric; amount numeric;
  winner jsonb; participant jsonb;
BEGIN
  PERFORM 1 FROM competitions WHERE id=p_competition_id AND status='completed'
    AND winner_selection_mode='admin_selected' AND NOT coalesce(is_settled,false) FOR UPDATE;
  IF NOT FOUND OR EXISTS(SELECT FROM competition_settlement_seals WHERE competition_id=p_competition_id)
    OR EXISTS(SELECT FROM competition_settlements WHERE competition_id=p_competition_id) THEN
    RAISE EXCEPTION 'Approval unavailable or already sealed for settlement';
  END IF;
  snap := ranked_approval_snapshot(p_competition_id);
  n := (snap->>'entries')::int;
  cap := greatest(1,n/2);
  IF n=0 OR n<>(snap->>'scores')::int OR jsonb_array_length(snap->'ranking') IS DISTINCT FROM n
     OR jsonb_array_length(p_winners) IS DISTINCT FROM cap
     OR (SELECT count(DISTINCT lower(w->>'walletAddress')) FROM jsonb_array_elements(p_winners) w)<>cap THEN
    RAISE EXCEPTION 'Complete confirmed ranking and exactly the top half of distinct wallets required';
  END IF;
  IF EXISTS(SELECT FROM jsonb_array_elements(snap->'ranking') WITH ORDINALITY AS r(p,i)
    WHERE (p->>'rank') IS NULL OR (i>cap AND (p->>'rank')::int<=cap) OR (p->>'stake') IS NULL OR (p->>'stake')::numeric<0) THEN
    RAISE EXCEPTION 'Invalid stakes or unresolved paid ranks';
  END IF;
  SELECT sum((p->>'stake')::numeric) INTO gross FROM jsonb_array_elements(snap->'ranking') p;
  IF snap->'funding' <> 'null'::jsonb THEN
    IF EXISTS(SELECT FROM jsonb_array_elements(snap->'funding') f WHERE f->>'chain' IS DISTINCT FROM '84532'
      OR f->>'confirmed' IS DISTINCT FROM 'true' OR coalesce(f->>'tx','') !~ '^0x[0-9a-fA-F]{64}$') THEN
      RAISE EXCEPTION 'Invalid funding evidence';
    END IF;
    SELECT gross+sum((f->>'amount')::numeric) INTO gross FROM jsonb_array_elements(snap->'funding') f;
  END IF;
  FOR i IN 0..cap-1 LOOP
    winner := p_winners->i;
    participant := snap->'ranking'->i;
    amount := (winner->>'amountBaseUnits')::bigint;
    IF (participant->>'rank')::int IS DISTINCT FROM i+1 OR participant->>'userId' IS DISTINCT FROM winner->>'userId'
      OR participant->>'walletAddress' IS DISTINCT FROM lower(winner->>'walletAddress')
      OR amount IS NULL OR amount<=0 OR amount>=previous THEN
      RAISE EXCEPTION 'Invalid ranked winner, wallet or amount';
    END IF;
    paid := paid+amount;
    previous := amount;
  END LOOP;
  IF paid IS DISTINCT FROM gross-floor(gross*500/10000) THEN RAISE EXCEPTION 'Incorrect net prize total'; END IF;
  INSERT INTO competition_approval_batches(batch_id,competition_id,approved_by,snapshot,winners)
    VALUES(p_batch_id,p_competition_id,p_approved_by,snap,p_winners);
  PERFORM write_ranked_approval_rows(p_competition_id,p_batch_id,p_approved_by,p_note,p_winners);
END $$;

CREATE FUNCTION public.seal_competition_winner_approvals(p_competition_id uuid,p_batch_id uuid,p_result_hash text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  PERFORM 1 FROM competitions WHERE id=p_competition_id AND status='completed' AND winner_selection_mode='admin_selected'
    AND escrow_competition_id IS NOT NULL FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT FROM competition_approval_batches b WHERE b.batch_id=p_batch_id
      AND b.competition_id=p_competition_id AND b.snapshot=ranked_approval_snapshot(p_competition_id)
      AND jsonb_array_length(b.winners)=(SELECT count(*) FROM competition_winner_approvals a
        WHERE a.competition_id=p_competition_id AND a.approval_batch_id=p_batch_id AND a.status='approved')) THEN
    RAISE EXCEPTION 'Missing or stale ranked approval snapshot. Reapprove before settlement.';
  END IF;
  INSERT INTO competition_settlement_seals(competition_id,batch_id,result_hash)
    VALUES(p_competition_id,p_batch_id,p_result_hash) ON CONFLICT(competition_id) DO NOTHING;
  IF NOT EXISTS(SELECT FROM competition_settlement_seals WHERE competition_id=p_competition_id
    AND batch_id=p_batch_id AND result_hash=p_result_hash) THEN RAISE EXCEPTION 'Settlement commitment changed'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.replace_competition_winner_approvals(uuid,uuid,uuid,text,jsonb),
  public.seal_competition_winner_approvals(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.replace_competition_winner_approvals(uuid,uuid,uuid,text,jsonb),
  public.seal_competition_winner_approvals(uuid,uuid,text) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
