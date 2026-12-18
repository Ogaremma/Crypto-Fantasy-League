-- Additive Migration (LOCAL TESTING ONLY — do not apply to production without approval):
-- Phase 1: chain transaction intent / relayer audit model for Base Sepolia (84532).
-- SECURITY: NO private keys, seed phrases, xprv, mnemonics, signed payloads, or provider secrets.
-- Stores only public refs/hashes/metadata. Default runtime remains fail-closed (no signing/broadcast).

BEGIN;

CREATE TABLE IF NOT EXISTS public.chain_tx_intents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  idempotency_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL CHECK (
    kind IN (
      'usdc_transfer','erc20_approve','escrow_create_competition','escrow_fund_prize_pool',
      'escrow_enter_competition','escrow_settle_competition','escrow_cancel_competition',
      'escrow_refund_entry','escrow_claim_prize','escrow_claim_platform_fee'
    )
  ),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending','blocked','submitted','confirmed','failed','cancelled')
  ),
  chain_id INTEGER NOT NULL DEFAULT 84532 CHECK (chain_id = 84532),
  signer_ref_kind TEXT NOT NULL CHECK (signer_ref_kind IN ('platform_treasury','platform_escrow_admin','user_participant')),
  signer_role TEXT CHECK (signer_role IN ('COMPETITION_ADMIN_ROLE','SETTLER_ROLE','DEFAULT_ADMIN_ROLE','PAUSER_ROLE')),
  signer_user_id UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
  signer_wallet_account_id UUID REFERENCES public.wallet_accounts(id) ON DELETE RESTRICT,
  signer_address TEXT CHECK (signer_address IS NULL OR signer_address ~ '^0x[a-fA-F0-9]{40}$'),
  requested_by_user_id UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
  requested_by_role TEXT NOT NULL CHECK (requested_by_role IN ('user','admin','super_admin','system')),
  to_address TEXT NOT NULL CHECK (to_address ~ '^0x[a-fA-F0-9]{40}$'),
  token_address TEXT CHECK (token_address IS NULL OR token_address ~ '^0x[a-fA-F0-9]{40}$'),
  expected_contract_address TEXT CHECK (expected_contract_address IS NULL OR expected_contract_address ~ '^0x[a-fA-F0-9]{40}$'),
  function_name TEXT,
  args_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  value_wei TEXT NOT NULL DEFAULT '0' CHECK (value_wei ~ '^[0-9]+$'),
  amount_base_units TEXT CHECK (amount_base_units IS NULL OR amount_base_units ~ '^[0-9]+$'),
  payload_hash TEXT NOT NULL CHECK (payload_hash ~ '^0x[a-fA-F0-9]{64}$'),
  tx_hash TEXT CHECK (tx_hash IS NULL OR tx_hash ~ '^0x[a-fA-F0-9]{64}$'),
  nonce BIGINT CHECK (nonce IS NULL OR nonce >= 0),
  gas_limit_cap TEXT CHECK (gas_limit_cap IS NULL OR gas_limit_cap ~ '^[0-9]+$'),
  max_fee_per_gas_wei TEXT CHECK (max_fee_per_gas_wei IS NULL OR max_fee_per_gas_wei ~ '^[0-9]+$'),
  max_priority_fee_per_gas_wei TEXT CHECK (max_priority_fee_per_gas_wei IS NULL OR max_priority_fee_per_gas_wei ~ '^[0-9]+$'),
  confirmations_required INTEGER NOT NULL DEFAULT 12 CHECK (confirmations_required >= 12),
  observed_confirmations INTEGER NOT NULL DEFAULT 0 CHECK (observed_confirmations >= 0),
  block_number BIGINT CHECK (block_number IS NULL OR block_number >= 0),
  receipt_status TEXT CHECK (receipt_status IS NULL OR receipt_status IN ('not_found','pending','success','reverted')),
  expected_events_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  observed_events_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  related_competition_id UUID REFERENCES public.competitions(id) ON DELETE RESTRICT,
  related_withdrawal_id UUID REFERENCES public.usdc_withdrawals(id) ON DELETE RESTRICT,
  related_escrow_competition_id TEXT,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_error_code TEXT,
  last_error_safe TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 5 CHECK (max_attempts > 0),
  next_retry_at TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ,
  confirmed_at TIMESTAMPTZ,
  failed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chain_tx_intents_user_signer_chk CHECK ((signer_ref_kind = 'user_participant' AND signer_user_id IS NOT NULL) OR (signer_ref_kind <> 'user_participant')),
  CONSTRAINT chain_tx_intents_admin_role_chk CHECK ((signer_ref_kind = 'platform_escrow_admin' AND signer_role IS NOT NULL) OR (signer_ref_kind <> 'platform_escrow_admin'))
);

CREATE INDEX IF NOT EXISTS chain_tx_intents_status_retry_idx ON public.chain_tx_intents (status, next_retry_at, created_at);
CREATE INDEX IF NOT EXISTS chain_tx_intents_kind_competition_idx ON public.chain_tx_intents (kind, related_competition_id, created_at DESC);
CREATE INDEX IF NOT EXISTS chain_tx_intents_signer_user_idx ON public.chain_tx_intents (signer_user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS chain_tx_intents_tx_hash_idx ON public.chain_tx_intents (tx_hash) WHERE tx_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS chain_tx_intents_withdrawal_idx ON public.chain_tx_intents (related_withdrawal_id) WHERE related_withdrawal_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS chain_tx_intents_active_idempotency_uidx ON public.chain_tx_intents (idempotency_key);

CREATE TABLE IF NOT EXISTS public.chain_tx_intent_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  intent_id UUID NOT NULL REFERENCES public.chain_tx_intents(id) ON DELETE RESTRICT,
  event_type TEXT NOT NULL CHECK (event_type IN ('created','policy_blocked','claimed','submitted','receipt_observed','confirmed','failed','cancelled','retry_scheduled','note')),
  actor_user_id UUID REFERENCES public.profiles(id) ON DELETE RESTRICT,
  actor_role TEXT NOT NULL DEFAULT 'system' CHECK (actor_role IN ('user','admin','super_admin','system')),
  old_status TEXT,
  new_status TEXT,
  tx_hash TEXT CHECK (tx_hash IS NULL OR tx_hash ~ '^0x[a-fA-F0-9]{64}$'),
  message_safe TEXT,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chain_tx_intent_events_intent_idx ON public.chain_tx_intent_events (intent_id, created_at DESC);

ALTER TABLE public.wallet_accounts
  ADD COLUMN IF NOT EXISTS key_ref TEXT,
  ADD COLUMN IF NOT EXISTS key_version INTEGER CHECK (key_version IS NULL OR key_version >= 1),
  ADD COLUMN IF NOT EXISTS signing_provider TEXT,
  ADD COLUMN IF NOT EXISTS signing_enabled BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS public_key TEXT;

ALTER TABLE public.wallet_accounts DROP CONSTRAINT IF EXISTS wallet_accounts_no_private_key_chk;
ALTER TABLE public.wallet_accounts ADD CONSTRAINT wallet_accounts_no_private_key_chk CHECK (
  (key_ref IS NULL OR key_ref !~* '(private|seed|mnemonic|xprv|tprv)')
  AND (provider_wallet_id IS NULL OR provider_wallet_id !~* '(private|seed|mnemonic|xprv|tprv)')
  AND (public_key IS NULL OR public_key !~* '(private|seed|mnemonic|xprv|tprv)')
);

COMMENT ON TABLE public.chain_tx_intents IS 'Additive Base Sepolia tx intent queue/audit. Public refs/hashes only; NO private keys or signed payloads.';
COMMENT ON TABLE public.chain_tx_intent_events IS 'Append-only audit events for chain tx intents. No secrets.';
COMMENT ON COLUMN public.wallet_accounts.key_ref IS 'Provider-managed key reference only (no private key material).';
COMMENT ON COLUMN public.wallet_accounts.public_key IS 'Optional public key/address metadata only; never private key material.';

CREATE OR REPLACE FUNCTION public.touch_chain_tx_intents_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at = now(); RETURN NEW; END; $$;
DROP TRIGGER IF EXISTS trg_chain_tx_intents_touch_updated_at ON public.chain_tx_intents;
CREATE TRIGGER trg_chain_tx_intents_touch_updated_at BEFORE UPDATE ON public.chain_tx_intents
FOR EACH ROW EXECUTE FUNCTION public.touch_chain_tx_intents_updated_at();

ALTER TABLE public.chain_tx_intents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chain_tx_intent_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "chain_tx_intents_service_all" ON public.chain_tx_intents;
CREATE POLICY "chain_tx_intents_service_all" ON public.chain_tx_intents FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');
DROP POLICY IF EXISTS "chain_tx_intent_events_service_all" ON public.chain_tx_intent_events;
CREATE POLICY "chain_tx_intent_events_service_all" ON public.chain_tx_intent_events FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');
REVOKE ALL ON TABLE public.chain_tx_intents FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.chain_tx_intent_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.chain_tx_intents TO service_role;
GRANT ALL ON TABLE public.chain_tx_intent_events TO service_role;

CREATE OR REPLACE FUNCTION public.create_chain_tx_intent(
  p_idempotency_key TEXT, p_kind TEXT, p_chain_id INTEGER, p_signer_ref_kind TEXT, p_signer_role TEXT,
  p_signer_user_id UUID, p_signer_wallet_account_id UUID, p_signer_address TEXT, p_requested_by_user_id UUID,
  p_requested_by_role TEXT, p_to_address TEXT, p_token_address TEXT, p_expected_contract_address TEXT,
  p_function_name TEXT, p_args_json JSONB, p_value_wei TEXT, p_amount_base_units TEXT, p_payload_hash TEXT,
  p_expected_events_json JSONB DEFAULT '[]'::jsonb, p_related_competition_id UUID DEFAULT NULL,
  p_related_withdrawal_id UUID DEFAULT NULL, p_related_escrow_competition_id TEXT DEFAULT NULL,
  p_metadata_json JSONB DEFAULT '{}'::jsonb
) RETURNS public.chain_tx_intents LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), '');
  v_existing public.chain_tx_intents%ROWTYPE;
  v_row public.chain_tx_intents%ROWTYPE;
BEGIN
  IF v_role <> 'service_role' AND auth.role() IS NOT NULL THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501'; END IF;
  IF p_chain_id <> 84532 THEN RAISE EXCEPTION 'Only Base Sepolia (84532) intents are allowed' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_existing FROM public.chain_tx_intents WHERE idempotency_key = trim(p_idempotency_key);
  IF FOUND THEN RETURN v_existing; END IF;
  INSERT INTO public.chain_tx_intents (
    idempotency_key, kind, chain_id, signer_ref_kind, signer_role, signer_user_id, signer_wallet_account_id,
    signer_address, requested_by_user_id, requested_by_role, to_address, token_address, expected_contract_address,
    function_name, args_json, value_wei, amount_base_units, payload_hash, expected_events_json,
    related_competition_id, related_withdrawal_id, related_escrow_competition_id, metadata_json
  ) VALUES (
    trim(p_idempotency_key), p_kind, p_chain_id, p_signer_ref_kind, p_signer_role, p_signer_user_id, p_signer_wallet_account_id,
    lower(p_signer_address), p_requested_by_user_id, p_requested_by_role, lower(p_to_address), lower(p_token_address), lower(p_expected_contract_address),
    p_function_name, coalesce(p_args_json,'[]'::jsonb), coalesce(p_value_wei,'0'), p_amount_base_units, lower(p_payload_hash),
    coalesce(p_expected_events_json,'[]'::jsonb), p_related_competition_id, p_related_withdrawal_id, p_related_escrow_competition_id, coalesce(p_metadata_json,'{}'::jsonb)
  ) RETURNING * INTO v_row;
  INSERT INTO public.chain_tx_intent_events (intent_id, event_type, actor_user_id, actor_role, old_status, new_status, message_safe, metadata_json)
  VALUES (v_row.id, 'created', p_requested_by_user_id, p_requested_by_role, NULL, v_row.status, 'Intent created (fail-closed; no signing performed)', jsonb_build_object('kind', p_kind));
  RETURN v_row;
END; $$;
REVOKE ALL ON FUNCTION public.create_chain_tx_intent(TEXT,TEXT,INTEGER,TEXT,TEXT,UUID,UUID,TEXT,UUID,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT,TEXT,TEXT,JSONB,UUID,UUID,TEXT,JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_chain_tx_intent(TEXT,TEXT,INTEGER,TEXT,TEXT,UUID,UUID,TEXT,UUID,TEXT,TEXT,TEXT,TEXT,TEXT,JSONB,TEXT,TEXT,TEXT,JSONB,UUID,UUID,TEXT,JSONB) TO service_role;

CREATE OR REPLACE FUNCTION public.get_chain_tx_intent_by_idempotency(p_idempotency_key TEXT)
RETURNS public.chain_tx_intents LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE v_role TEXT := coalesce(auth.role(), current_setting('request.jwt.claim.role', true), ''); v_row public.chain_tx_intents%ROWTYPE;
BEGIN
  IF v_role <> 'service_role' AND auth.role() IS NOT NULL THEN RAISE EXCEPTION 'Not authorized' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_row FROM public.chain_tx_intents WHERE idempotency_key = trim(p_idempotency_key);
  RETURN v_row;
END; $$;
REVOKE ALL ON FUNCTION public.get_chain_tx_intent_by_idempotency(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_chain_tx_intent_by_idempotency(TEXT) TO service_role;

COMMIT;
