-- Additive Migration (LOCAL TESTING ONLY — do not apply to production without approval):
-- Turnkey in-app wallet metadata for Base Sepolia (84532). Public refs only.
-- NO private keys, seeds, mnemonics, xprv/tprv, or provider secrets.

BEGIN;

ALTER TABLE public.wallet_accounts
  ADD COLUMN IF NOT EXISTS provider_sub_org_id TEXT,
  ADD COLUMN IF NOT EXISTS provider_wallet_account_id TEXT,
  ADD COLUMN IF NOT EXISTS provisioning_state TEXT NOT NULL DEFAULT 'unprovisioned',
  ADD COLUMN IF NOT EXISTS provisioned_at TIMESTAMPTZ;

ALTER TABLE public.wallet_accounts
  DROP CONSTRAINT IF EXISTS wallet_accounts_turnkey_public_refs_chk;
ALTER TABLE public.wallet_accounts
  ADD CONSTRAINT wallet_accounts_turnkey_public_refs_chk CHECK (
    (provider_sub_org_id IS NULL OR provider_sub_org_id !~* '(private|seed|mnemonic|xprv|tprv|BEGIN)')
    AND (provider_wallet_account_id IS NULL OR provider_wallet_account_id !~* '(private|seed|mnemonic|xprv|tprv|BEGIN)')
    AND (provisioning_state IN ('unprovisioned','pending','provisioned','failed','disabled'))
  );

CREATE UNIQUE INDEX IF NOT EXISTS wallet_accounts_provider_sub_org_uidx
  ON public.wallet_accounts (provider, provider_sub_org_id)
  WHERE provider_sub_org_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS wallet_accounts_provider_wallet_account_uidx
  ON public.wallet_accounts (provider, provider_wallet_account_id)
  WHERE provider_wallet_account_id IS NOT NULL;

COMMENT ON COLUMN public.wallet_accounts.provider_sub_org_id IS 'Turnkey/public provider sub-organization reference only; never secret material.';
COMMENT ON COLUMN public.wallet_accounts.provider_wallet_account_id IS 'Turnkey/public provider wallet account reference only; never secret material.';
COMMENT ON COLUMN public.wallet_accounts.provisioning_state IS 'Idempotent provisioning lifecycle marker; does not grant signing authority.';

COMMIT;
