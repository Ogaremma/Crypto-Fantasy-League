# Privy embedded-wallet integration notes

Status: **architecture only — not connected to a live provider.**

This project currently creates no wallet addresses and moves no funds. The wallet API
returns an honest `not_configured` / `integration_pending` response until the
prerequisites below are completed and reviewed.

## Official references

- Privy documentation: <https://docs.privy.io/>
- Privy LLM index: <https://docs.privy.io/llms.txt>
- Privy full LLM context: <https://docs.privy.io/llms-full.txt>
- Privy + Supabase custom auth recipe:
  <https://docs.privy.io/recipes/authentication/using-supabase-for-custom-auth>
- Privy Node SDK reference: <https://docs.privy.io/reference/node>

Do not rely on invented SDK methods. Check the current Privy docs before adding SDK
calls.

## Identity chain

1. Supabase Auth creates the immutable user ID and owns email/password, Google and
   MFA.
2. The user completes onboarding and chooses a unique public username.
3. The server links the Supabase user to a Privy identity or embedded wallet.
4. Only the public Base address and Privy identifiers are stored in Supabase.
5. Private keys never enter this repository, the browser, or Supabase.

The link between the Supabase user and the Privy identity must be verified
server-side. Do not assume the two sessions are linked just because they exist.

## Blocking prerequisites

The Privy custom-auth recipe requires more than an app ID and secret:

- Privy custom auth access / plan confirmation.
- Supabase JWT signing keys migrated to asymmetric keys.
- A JWKS endpoint available to Privy, for example:
  `https://<PROJECT_REF>.supabase.co/auth/v1/.well-known/jwks.json`
- A documented Supabase JWT audience/issuer configuration that matches Privy's
  requirements.
- A reviewed server-side linking and replay-protection design.
- Privacy, custody, sanctions and jurisdiction review before any real funds.

Do not enable mainnet transactions or real deposits/withdrawals while these items are
open.

## Planned wallet flow (not implemented)

1. Authenticated request hits `POST /api/wallet/provision`.
2. Server verifies the Supabase user and profile status.
3. Server checks the existing `wallet_accounts` row by unique `user_id`.
4. If Privy is not configured, return `not_configured` and do not write a fake address.
5. If configured, create or recover the embedded wallet through the Privy server SDK.
6. Store only the public address, chain, provider identifiers and status.
7. Return the wallet record to the authenticated user.

If a provider operation partially succeeds, persist a `pending` state and reconcile
before retrying. Never overwrite an existing address silently.

## Data model

`wallet_accounts` is defined in
`supabase/migrations/20241204000000_auth_profiles_roles_wallets.sql`.

Important fields:

- `user_id` — unique, references the Supabase Auth user/profile.
- `provider` — expected `privy`.
- `provider_wallet_id` — provider-side identifier, server-managed.
- `address` — public EVM address only.
- `chain_id` — Base chain ID.
- `status` — `not_configured`, `pending`, `ready`, `failed`, etc.

RLS allows users to read only their own wallet row. Writes are service-role only.

## Environment

```dotenv
NEXT_PUBLIC_PRIVY_APP_ID=
PRIVY_APP_SECRET=
PRIVY_JWT_VERIFICATION_KEY=
PRIVY_WEBHOOK_SECRET=
```

`PRIVY_APP_SECRET`, `PRIVY_JWT_VERIFICATION_KEY` and `PRIVY_WEBHOOK_SECRET` must never
be prefixed with `NEXT_PUBLIC_`.

## Asset policy

The only platform asset is native USDC on Base Mainnet:

- Chain ID: `8453`
- Contract: `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`
- Decimals: `6`

ETH is used only for gas. ETH, BASE, USDbC, bridged USDC and every other token are not
accepted as platform assets. Financial features remain disabled until a reconciled
ledger and approval process exist.

## Before enabling provisioning

- [ ] Confirm Privy plan/access and required custom-auth configuration.
- [ ] Migrate Supabase to asymmetric JWT signing keys and verify the JWKS endpoint.
- [ ] Define and test the Supabase-user ↔ Privy-identity linkage.
- [ ] Add replay protection, webhook verification and idempotency tests.
- [ ] Add server-side audit events for every provisioning attempt.
- [ ] Complete custody, sanctions, privacy and jurisdictional review.
- [ ] Keep mainnet disabled until explicitly approved.
