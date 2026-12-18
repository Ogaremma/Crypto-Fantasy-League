-- Additive Migration (LOCAL/DEV ONLY — do not apply to production/staging without approval):
-- Phase 3: worker claim/lease/recovery fields for isolated signing worker.
-- No secrets. No private keys. No signing/broadcast enablement.

BEGIN;

-- Allow worker lifecycle statuses (additive; keeps existing statuses).
ALTER TABLE public.chain_tx_intents
  DROP CONSTRAINT IF EXISTS chain_tx_intents_status_check;
ALTER TABLE public.chain_tx_intents
  ADD CONSTRAINT chain_tx_intents_status_check CHECK (
    status IN ('pending','claimed','processing','blocked','submitted','confirmed','failed','cancelled','retryable_failed')
  );

-- NOTE (local Anvil simulation only): this migration intentionally DOES NOT widen chain_id /
-- confirmations constraints for staging/production. Base remains restricted by existing schema
-- (84532 only, confirmations_required >= 2). For local Docker Supabase smoke tests only, a
-- separate manual/local-only SQL alteration may be applied and must NEVER be applied remotely.
-- The worker runtime/config additionally refuses non-local RPC/Supabase and refuses 84532/8453.

ALTER TABLE public.chain_tx_intents
  ADD COLUMN IF NOT EXISTS claimed_by TEXT,
  ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS lease_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_heartbeat_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS processing_started_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_attempt_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS submission_fingerprint TEXT,
  ADD COLUMN IF NOT EXISTS last_chain_error TEXT;

CREATE INDEX IF NOT EXISTS chain_tx_intents_claim_idx
  ON public.chain_tx_intents (status, lease_expires_at, next_retry_at, created_at);

-- Atomic claim of pending/retryable intents with lease. Service-role only.
CREATE OR REPLACE FUNCTION public.claim_chain_tx_intents(
  p_worker_id TEXT,
  p_limit INTEGER DEFAULT 10,
  p_lease_seconds INTEGER DEFAULT 60
)
RETURNS SETOF public.chain_tx_intents
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
BEGIN
  IF v_role <> 'service_role' AND auth.role() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_worker_id IS NULL OR length(trim(p_worker_id)) < 3 THEN
    RAISE EXCEPTION 'worker_id required' USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH candidates AS (
    SELECT id
    FROM public.chain_tx_intents
    WHERE (
        (status = 'pending' AND (next_retry_at IS NULL OR next_retry_at <= now()))
        OR (status = 'retryable_failed' AND (next_retry_at IS NULL OR next_retry_at <= now()) AND attempt_count < max_attempts)
        OR (status IN ('claimed','processing') AND lease_expires_at IS NOT NULL AND lease_expires_at < now())
      )
    ORDER BY created_at ASC
    FOR UPDATE SKIP LOCKED
    LIMIT GREATEST(1, LEAST(coalesce(p_limit, 10), 50))
  ), updated AS (
    UPDATE public.chain_tx_intents i
    SET status = 'claimed',
        claimed_by = trim(p_worker_id),
        claimed_at = now(),
        lease_expires_at = now() + make_interval(secs => GREATEST(15, LEAST(coalesce(p_lease_seconds, 60), 600))),
        last_heartbeat_at = now(),
        updated_at = now()
    FROM candidates c
    WHERE i.id = c.id
    RETURNING i.*
  )
  SELECT * FROM updated;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_chain_tx_intents(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_chain_tx_intents(TEXT, INTEGER, INTEGER) TO service_role;

-- Mark intent processing (lease heartbeat / state transition) - only owner worker may update claimed row.
CREATE OR REPLACE FUNCTION public.mark_chain_tx_intent_processing(
  p_intent_id UUID,
  p_worker_id TEXT,
  p_lease_seconds INTEGER DEFAULT 60
)
RETURNS public.chain_tx_intents
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_row public.chain_tx_intents%ROWTYPE;
BEGIN
  IF v_role <> 'service_role' AND auth.role() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  UPDATE public.chain_tx_intents
  SET status = 'processing',
      claimed_by = trim(p_worker_id),
      processing_started_at = coalesce(processing_started_at, now()),
      last_heartbeat_at = now(),
      lease_expires_at = now() + make_interval(secs => GREATEST(15, LEAST(coalesce(p_lease_seconds, 60), 600))),
      attempt_count = attempt_count + 1,
      last_attempt_at = now(),
      updated_at = now()
  WHERE id = p_intent_id
    AND claimed_by = trim(p_worker_id)
    AND status IN ('claimed','processing')
  RETURNING * INTO v_row;
  IF NOT FOUND THEN RAISE EXCEPTION 'Intent not claim-owned by worker or not claimable' USING ERRCODE = '40001'; END IF;
  RETURN v_row;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_chain_tx_intent_processing(UUID, TEXT, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mark_chain_tx_intent_processing(UUID, TEXT, INTEGER) TO service_role;

COMMIT;
