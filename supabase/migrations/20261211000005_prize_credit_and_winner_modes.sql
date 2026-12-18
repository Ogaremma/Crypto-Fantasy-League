-- Pending staging/production migration: requires explicit approval before applying to production.
-- Safe for LOCAL Supabase staging verification only.
--
-- Adds:
-- 1. `competitions.winner_selection_mode` ('automatic' | 'admin_selected').
-- 2. Append-only `competition_winner_approvals` audit records for admin-selected winners.
-- 3. Prize claim credit state (`credit_status`, `credit_journal_entry_id`, `credit_error`, `credited_at`).
-- 4. Atomic `verify_and_credit_competition_prize` RPC: validates the prize claim, credits the winner's
--    custodial USDC balance exactly once via `credit_usdc_competition_prize`, and marks the claim
--    claimed in the SAME database transaction (so claim status and ledger credit can never diverge).
-- 5. `record_competition_prize_credit_failure` RPC for best-effort failure observability (no money moves).

BEGIN;

-- ---------------------------------------------------------------------------
-- 1) Competition winner-selection mode
-- ---------------------------------------------------------------------------
ALTER TABLE public.competitions
  ADD COLUMN IF NOT EXISTS winner_selection_mode TEXT NOT NULL DEFAULT 'automatic';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'competitions_winner_selection_mode_valid'
  ) THEN
    ALTER TABLE public.competitions
      ADD CONSTRAINT competitions_winner_selection_mode_valid
      CHECK (winner_selection_mode IN ('automatic', 'admin_selected'));
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2) Auditable admin-selected winner approvals (append-only per batch)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.competition_winner_approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  competition_id UUID NOT NULL REFERENCES public.competitions(id) ON DELETE RESTRICT,
  approval_batch_id UUID NOT NULL DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  winner_address TEXT NOT NULL CHECK (winner_address ~ '^0x[a-fA-F0-9]{40}$'),
  rank INTEGER NOT NULL CHECK (rank > 0),
  amount_base_units BIGINT NOT NULL CHECK (amount_base_units > 0),
  status TEXT NOT NULL DEFAULT 'approved' CHECK (status IN ('approved', 'revoked')),
  approved_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  approval_note TEXT CHECK (approval_note IS NULL OR char_length(approval_note) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ,
  UNIQUE (competition_id, user_id, approval_batch_id)
);

CREATE INDEX IF NOT EXISTS idx_comp_winner_approvals_comp_status
  ON public.competition_winner_approvals (competition_id, status, rank);

ALTER TABLE public.competition_winner_approvals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "comp_winner_approvals_public_read" ON public.competition_winner_approvals;
CREATE POLICY "comp_winner_approvals_public_read" ON public.competition_winner_approvals
  FOR SELECT USING (status = 'approved');

DROP POLICY IF EXISTS "comp_winner_approvals_service_all" ON public.competition_winner_approvals;
CREATE POLICY "comp_winner_approvals_service_all" ON public.competition_winner_approvals
  FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');

-- ---------------------------------------------------------------------------
-- 3) Prize claim credit state
-- ---------------------------------------------------------------------------
ALTER TABLE public.competition_prize_claims
  ADD COLUMN IF NOT EXISTS credit_status TEXT NOT NULL DEFAULT 'not_credited',
  ADD COLUMN IF NOT EXISTS credit_journal_entry_id UUID,
  ADD COLUMN IF NOT EXISTS credit_error TEXT,
  ADD COLUMN IF NOT EXISTS credited_at TIMESTAMPTZ;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'competition_prize_claims_credit_status_valid'
  ) THEN
    ALTER TABLE public.competition_prize_claims
      ADD CONSTRAINT competition_prize_claims_credit_status_valid
      CHECK (credit_status IN ('not_credited', 'credited', 'failed'));
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4) Atomic verified prize claim credit
--    - Locks the claim row.
--    - Refuses if the verified winner wallet is not the claim's user.
--    - Refuses if the claimed amount is below the recorded allocation.
--    - Delegates the exact ledger movement to credit_usdc_competition_prize (idempotent).
--    - Marks the claim claimed + credited in the same transaction.
--    - Replays return the existing journal id without double-crediting.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.verify_and_credit_competition_prize(
  p_competition_id UUID,
  p_winner_address TEXT,
  p_user_id UUID,
  p_claimed_amount_base_units BIGINT,
  p_tx_hash TEXT,
  p_log_index INTEGER,
  p_idempotency_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_claim public.competition_prize_claims%ROWTYPE;
  v_journal_id UUID;
BEGIN
  IF v_caller_role <> 'service_role' AND auth.role() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_competition_id IS NULL OR p_user_id IS NULL THEN
    RAISE EXCEPTION 'Competition and user are required' USING ERRCODE = '22023';
  END IF;
  IF p_claimed_amount_base_units IS NULL OR p_claimed_amount_base_units <= 0 THEN
    RAISE EXCEPTION 'Verified prize amount must be positive' USING ERRCODE = '22023';
  END IF;
  IF p_tx_hash IS NULL OR p_tx_hash !~ '^0x[a-fA-F0-9]{64}$' THEN
    RAISE EXCEPTION 'Valid prize claim tx_hash is required' USING ERRCODE = '22023';
  END IF;
  IF p_log_index IS NULL OR p_log_index < 0 THEN
    RAISE EXCEPTION 'Valid prize claim log index is required' USING ERRCODE = '22023';
  END IF;
  IF p_idempotency_key IS NULL OR length(trim(p_idempotency_key)) < 8 THEN
    RAISE EXCEPTION 'Idempotency key is required' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_claim
  FROM public.competition_prize_claims
  WHERE competition_id = p_competition_id
    AND lower(winner_address) = lower(p_winner_address)
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No prize allocation exists for winner % in competition %', p_winner_address, p_competition_id
      USING ERRCODE = 'P0002';
  END IF;

  IF v_claim.user_id <> p_user_id THEN
    RAISE EXCEPTION 'Verified winner wallet does not belong to the allocated prize claim user'
      USING ERRCODE = '42501';
  END IF;

  IF v_claim.status = 'claimed' AND v_claim.credit_status = 'credited' THEN
    RETURN jsonb_build_object(
      'status', 'already_credited',
      'journalEntryId', v_claim.credit_journal_entry_id,
      'claimId', v_claim.id
    );
  END IF;

  IF v_claim.claim_tx_hash IS NOT NULL AND lower(v_claim.claim_tx_hash) <> lower(p_tx_hash) THEN
    RAISE EXCEPTION 'Prize claim is already linked to a different claim transaction'
      USING ERRCODE = '22023';
  END IF;

  IF p_claimed_amount_base_units < v_claim.amount_base_units THEN
    RAISE EXCEPTION 'Verified prize amount (%) is less than allocated amount (%)',
      p_claimed_amount_base_units, v_claim.amount_base_units
      USING ERRCODE = '22023';
  END IF;

  SELECT public.credit_usdc_competition_prize(
    p_user_id,
    p_competition_id,
    p_claimed_amount_base_units,
    p_tx_hash,
    trim(p_idempotency_key)
  ) INTO v_journal_id;

  UPDATE public.competition_prize_claims
  SET status = 'claimed',
      claim_tx_hash = lower(p_tx_hash),
      claimed_at = now(),
      credit_status = 'credited',
      credit_journal_entry_id = v_journal_id,
      credit_error = NULL,
      credited_at = now()
  WHERE id = v_claim.id;

  RETURN jsonb_build_object(
    'status', 'credited',
    'journalEntryId', v_journal_id,
    'claimId', v_claim.id,
    'amountBaseUnits', p_claimed_amount_base_units::text
  );
END;
$$;

REVOKE ALL ON FUNCTION public.verify_and_credit_competition_prize(UUID, TEXT, UUID, BIGINT, TEXT, INTEGER, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_and_credit_competition_prize(UUID, TEXT, UUID, BIGINT, TEXT, INTEGER, TEXT) TO service_role;

-- ---------------------------------------------------------------------------
-- 5) Best-effort credit failure marker (never moves money; retry remains safe)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.record_competition_prize_credit_failure(
  p_claim_id UUID,
  p_error TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_caller_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
BEGIN
  IF v_caller_role <> 'service_role' AND auth.role() IS NOT NULL THEN
    RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501';
  END IF;
  IF p_claim_id IS NULL THEN
    RETURN;
  END IF;

  UPDATE public.competition_prize_claims
  SET credit_status = 'failed',
      credit_error = left(coalesce(p_error, 'unknown prize credit failure'), 1000)
  WHERE id = p_claim_id
    AND credit_status <> 'credited';
END;
$$;

REVOKE ALL ON FUNCTION public.record_competition_prize_credit_failure(UUID, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_competition_prize_credit_failure(UUID, TEXT) TO service_role;

-- ---------------------------------------------------------------------------
-- 6) Least-privilege table grants
--    The table is publicly readable (approved rows, gated by RLS) but only the
--    service role may write. This also removes Supabase's default TRUNCATE
--    grant from anon/authenticated (TRUNCATE bypasses RLS).
-- ---------------------------------------------------------------------------
REVOKE ALL ON TABLE public.competition_winner_approvals FROM anon, authenticated;
GRANT SELECT ON TABLE public.competition_winner_approvals TO anon, authenticated;
GRANT ALL ON TABLE public.competition_winner_approvals TO service_role;

COMMIT;
