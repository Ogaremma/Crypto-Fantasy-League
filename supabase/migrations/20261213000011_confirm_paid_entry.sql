-- The backend verifies the receipt. Lock the application records while matching
-- the decoded event and committing both the ledger transfer and the entry.
CREATE OR REPLACE FUNCTION public.confirm_verified_paid_entry(
  p_user_id uuid, p_competition_id uuid, p_escrow_competition_id bigint,
  p_participant text, p_squad_id uuid, p_stake_base_units bigint,
  p_escrow_contract_address text, p_tx_hash text, p_log_index integer
) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  competition public.competitions%ROWTYPE;
  entry public.entries%ROWTYPE;
  journal_id uuid;
  receipt_key text := 'escrow_entry:84532:' || lower(p_tx_hash) || ':' || p_log_index;
BEGIN
  IF p_log_index IS NULL OR p_log_index < 0 OR p_tx_hash IS NULL OR p_tx_hash !~ '^0x[0-9a-fA-F]{64}$'
     OR p_stake_base_units IS NULL OR p_stake_base_units <= 0 THEN
    RAISE EXCEPTION 'Invalid paid entry receipt';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('usdc_comp_pool:' || p_competition_id::text));
  SELECT * INTO competition FROM public.competitions WHERE id=p_competition_id FOR SHARE;
  IF NOT FOUND OR competition.escrow_competition_id IS NULL
     OR competition.escrow_competition_id IS DISTINCT FROM p_escrow_competition_id THEN
    RAISE EXCEPTION 'Paid entry does not match the linked escrow competition';
  END IF;
  IF competition.max_entry_stake > competition.min_entry_stake AND competition.min_entry_stake > 0 THEN
    IF p_stake_base_units NOT BETWEEN competition.min_entry_stake * 1000000 AND competition.max_entry_stake * 1000000 THEN
      RAISE EXCEPTION 'Stake outside competition bounds';
    END IF;
  ELSIF p_stake_base_units <> competition.entry_fee THEN
    RAISE EXCEPTION 'Stake does not match competition entry fee';
  END IF;

  PERFORM 1 FROM public.wallet_accounts WHERE user_id=p_user_id AND status='ready'
    AND chain_id=84532 AND lower(address)=lower(p_participant) FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Paid entry wallet mismatch'; END IF;
  SELECT e.* INTO entry FROM public.entries e JOIN public.squads s ON s.id=e.squad_id
    WHERE e.competition_id=p_competition_id AND e.user_id=p_user_id AND e.squad_id=p_squad_id
      AND s.is_snapshot AND s.user_id=e.user_id AND s.competition_id=e.competition_id
    FOR UPDATE OF e FOR SHARE OF s;
  IF NOT FOUND THEN RAISE EXCEPTION 'Paid entry does not match the locked squad'; END IF;

  IF entry.status='confirmed' AND lower(entry.tx_hash)=lower(p_tx_hash) AND entry.entry_stake=p_stake_base_units THEN
    SELECT id INTO journal_id FROM public.usdc_journal_entries WHERE idempotency_key=receipt_key
      AND entry_type='competition_pool_transfer' AND competition_id=p_competition_id AND created_by=p_user_id
      AND metadata->>'escrowContract'=lower(p_escrow_contract_address)
      AND metadata->>'stakeBaseUnits'=p_stake_base_units::text;
    IF FOUND THEN RETURN journal_id; END IF;
  END IF;
  -- The contract enforces its registration window when accepting the entry.
  -- Finality can arrive later. Only reconcile an existing pending reservation
  -- before scoring, never create a new participant from a receipt.
  IF entry.status <> 'pending' OR (entry.tx_hash IS NOT NULL AND lower(entry.tx_hash) <> lower(p_tx_hash))
     OR entry.entry_stake NOT IN (0, p_stake_base_units)
     OR competition.status NOT IN ('registration_open','registration_closed','in_progress','completed')
     OR competition.is_settled IS TRUE
     OR EXISTS (SELECT 1 FROM public.competition_scores WHERE competition_id=p_competition_id)
     OR EXISTS (SELECT 1 FROM public.competition_approval_batches WHERE competition_id=p_competition_id)
     OR EXISTS (SELECT 1 FROM public.competition_settlements WHERE competition_id=p_competition_id) THEN
    RAISE EXCEPTION 'Paid entry is no longer pending for this receipt';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.usdc_journal_entries WHERE competition_id=p_competition_id
      AND created_by=p_user_id AND entry_type='competition_reserve' AND metadata->>'stakeBaseUnits'=p_stake_base_units::text)
    OR EXISTS (SELECT 1 FROM public.usdc_journal_entries WHERE competition_id=p_competition_id
      AND created_by=p_user_id AND entry_type IN ('competition_pool_transfer','competition_refund')) THEN
    RAISE EXCEPTION 'No matching outstanding competition reservation';
  END IF;

  journal_id := public.confirm_usdc_competition_entry_to_escrow(p_user_id,p_competition_id,
    p_stake_base_units,p_escrow_contract_address,p_tx_hash,receipt_key);
  IF NOT EXISTS (SELECT 1 FROM public.usdc_journal_entries WHERE id=journal_id AND competition_id=p_competition_id
    AND entry_type='competition_pool_transfer' AND created_by=p_user_id AND tx_hash=lower(p_tx_hash)
    AND metadata->>'stakeBaseUnits'=p_stake_base_units::text AND metadata->>'escrowContract'=lower(p_escrow_contract_address)) THEN
    RAISE EXCEPTION 'Receipt already recorded against another entry';
  END IF;
  UPDATE public.entries SET tx_hash=lower(p_tx_hash), entry_stake=p_stake_base_units, status='confirmed' WHERE id=entry.id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Paid entry update failed'; END IF;
  RETURN journal_id;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_verified_paid_entry(uuid,uuid,bigint,text,uuid,bigint,text,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_verified_paid_entry(uuid,uuid,bigint,text,uuid,bigint,text,text,integer) TO service_role;
NOTIFY pgrst, 'reload schema';
