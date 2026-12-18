BEGIN;
-- Store the expected hash before sending. Only the worker that successfully binds
-- the reservation can broadcast. A crash leaves a hash for receipt-only recovery.
CREATE UNIQUE INDEX IF NOT EXISTS treasury_withdrawal_tx_unique ON public.usdc_withdrawals(lower(tx_hash)) WHERE tx_hash IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS treasury_nonce_unique ON public.chain_tx_intents(submission_fingerprint)
  WHERE signer_ref_kind='platform_treasury' AND submission_fingerprint IS NOT NULL;

CREATE OR REPLACE FUNCTION public.bind_treasury_transfer(p_intent uuid,p_worker text,p_hash text,p_signer text,
  p_fingerprint text,p_recipient text,p_amount bigint) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE i chain_tx_intents%ROWTYPE;
BEGIN
  SELECT * INTO i FROM chain_tx_intents WHERE id=p_intent AND claimed_by=p_worker AND lease_expires_at>now()
    AND status='processing' AND tx_hash IS NULL AND kind='usdc_transfer' AND signer_ref_kind='platform_treasury'
    AND chain_id=84532 AND amount_base_units=p_amount::text AND p_amount BETWEEN 1 AND 1000000000
    AND (signer_address IS NULL OR lower(signer_address)=lower(p_signer)) FOR UPDATE;
  IF NOT FOUND OR p_hash IS NULL OR p_fingerprint IS NULL THEN RAISE EXCEPTION 'No active unbound treasury lease'; END IF;
  UPDATE usdc_withdrawals SET tx_hash=lower(p_hash),status='queued',updated_at=now()
    WHERE id=i.related_withdrawal_id AND user_id=i.requested_by_user_id AND mfa_verified
      AND reserve_journal_entry_id IS NOT NULL AND tx_hash IS NULL AND status IN ('signing_disabled','queued')
      AND lower(destination_address)=lower(p_recipient) AND amount_base_units=p_amount AND chain_id=84532;
  IF NOT FOUND THEN RAISE EXCEPTION 'Withdrawal unavailable for binding'; END IF;
  UPDATE chain_tx_intents SET tx_hash=lower(p_hash),signer_address=lower(p_signer),
    submission_fingerprint=p_fingerprint,updated_at=now() WHERE id=i.id;
END $$;
REVOKE ALL ON FUNCTION public.bind_treasury_transfer(uuid,text,text,text,text,text,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.bind_treasury_transfer(uuid,text,text,text,text,text,bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.guard_bound_withdrawal() RETURNS trigger LANGUAGE plpgsql SET search_path=public AS $$
BEGIN
  IF OLD.tx_hash IS NOT NULL THEN
    IF NEW.tx_hash IS DISTINCT FROM OLD.tx_hash OR NEW.user_id<>OLD.user_id OR NEW.destination_address<>OLD.destination_address
       OR NEW.amount_base_units<>OLD.amount_base_units THEN RAISE EXCEPTION 'Bound withdrawal cannot change'; END IF;
    IF NEW.status IN ('failed','cancelled') AND OLD.status<>NEW.status AND NOT EXISTS(
      SELECT FROM chain_tx_intents WHERE related_withdrawal_id=OLD.id AND tx_hash=OLD.tx_hash
        AND receipt_status='reverted' AND observed_confirmations>=confirmations_required AND status='failed'
    ) THEN RAISE EXCEPTION 'Bound withdrawal requires confirmed revert before release'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER guard_bound_withdrawal BEFORE UPDATE ON public.usdc_withdrawals
  FOR EACH ROW EXECUTE FUNCTION public.guard_bound_withdrawal();
NOTIFY pgrst,'reload schema';
COMMIT;
