# Secure Signing / Relayer Architecture (Phases 0-2 implemented)

**Status:** Phase 0-2 implemented locally (docs + additive migration + fail-closed adapter/policy). **No signing, no broadcasting, no KMS/HSM/MPC activation, no paid provider, no paid entry/withdrawal enablement.**

## 1. Trust Boundaries
- **Browser (untrusted):** may request actions; never sees secrets, never signs, never gets service-role access.
- **Next.js app server (trusted app control plane):** authenticates via Supabase Auth, enforces role checks (`requireAdminProfile` / user auth), validates business rules, writes/reads intents and ledger rows via service role. **Does not hold private keys and does not broadcast txs.**
- **Supabase Postgres (trusted data plane):** source of truth for users/profiles/wallet mappings, USDC double-entry ledger, escrow linkage, and tx intents/audit. RLS + service-role-only RPCs for sensitive tables.
- **Isolated signing/relayer worker (future, separate process/VPC/HSM boundary):** only component allowed to request signatures/broadcast after policy checks. Not implemented/enabled in this phase.
- **KMS/HSM/MPC provider (future, approved only):** holds signing keys; returns signatures/tx submissions under policy. No key export to app/DB.
- **Base Sepolia RPC / contracts (external):** read/receipt verification source; chain truth for confirmations/events.

## 2. Signer Roles / Refs
- `platform_treasury` � platform-controlled treasury signer (withdrawals/treasury ops). **No key configured.**
- `platform_escrow_admin` with role (`COMPETITION_ADMIN_ROLE|SETTLER_ROLE|DEFAULT_ADMIN_ROLE|PAUSER_ROLE`) � admin escrow ops. **No key configured.**
- `user_participant` � per-user competition entry signer; must resolve to the user's signable wallet address. **Current xpub wallets are receive-only and cannot sign.**

## 3. Transaction Lifecycle (design + Phase 2 scaffolding)
1. **Request** (authenticated server action): validate auth/role/business rules.
2. **Plan**: compute deterministic payload hash, idempotency key, expected contract/token/chain/events/amount caps.
3. **Intent create (DB)**: insert `chain_tx_intents` (pending) + audit event; unique idempotency key prevents duplicates.
4. **Policy gate**: `validateRelayerTxIntent()` enforces chain=84532, token/contract allowlist, function allowlist, amount caps, role/signer match.
5. **Submit (future worker only)**: isolated relayer calls approved KMS/HSM/MPC adapter; app never signs. **Currently fail-closed.**
6. **Observe**: store tx hash/receipt metadata/confirmations/events (public data only).
7. **Finalize (idempotent)**: only after confirmed receipt + expected event args; ledger/state updates via existing atomic RPCs/services.
8. **Failure/retry**: safe error recorded (redacted), retry only by idempotency key; no balance debit on unconfirmed chain failure.

## 4. Security Controls (implemented/enforced now)
- `FailClosedRelayerSigner` default; `getIsolatedRelayerSigner()` returns fail-closed adapter.
- Generalized policy validation rejects: wrong chain (non-84532), wrong/missing USDC token, wrong escrow/contract target, zero/invalid addresses, missing/short idempotency key, amount <=0, per-tx caps, unauthorized role, wrong signer kind.
- Secret redaction (`redactSensitive`) strips key/seed/mnemonic/private-key-like patterns and long hex blobs from safe error messages.
- Intent store uses service-role client only; DB tables are RLS-enabled with service-role-only policies and REVOKE from anon/authenticated.
- No private keys/seeds/signed payloads/provider secrets stored. `wallet_accounts` additive check blocks obvious secret markers in key_ref/provider_wallet_id/public_key.
- Existing xpub receive-only flow unchanged; no wallet address replacement.
- Paid entries/withdrawal signing remain disabled.

## 5. Outstanding Blockers (Phase 3+ / approval required)
- Approved signer provider (AWS KMS / GCP KMS / Turnkey / CDP / Fireblocks) and funding/contract ops approval.
- Per-user signable wallet provisioning (provider-managed key refs) because `CompetitionEscrow` uses `msg.sender`; xpub addresses cannot sign.
- Isolated worker deployment, nonce management, RPC, receipt/event reconciler, alerting/circuit breaker.
- Base Sepolia escrow deployment/config, role grants to signer addresses, end-to-end on-chain tests.
- External security audit before any real-value/mainnet use.


## 6. Phase 3 Status (Local Anvil only)

Implemented (local-only; no prod/staging; no real networks):
- Worker: `backend/signing/worker/{config,local-dev-signer,tx-planner,supabase,intent-store-worker,runner,local-anvil-worker}.ts`.
- Claim/idempotency/recovery: atomic claim RPC (`claim_chain_tx_intents`) with safe fallback; marks processing; resumes existing `tx_hash` (receipt lookup, no blind resubmit); confirms only after receipt success + expected event verification + required confirmations; lease/attempt fields updated.
- Safety/fail-closed: refuses production/staging/Vercel; requires `SIGNING_WORKER_ALLOW_LOCAL=true`; refuses non-local Supabase/RPC and Base Sepolia/Mainnet (84532/8453); allowlisted contracts/functions/chain/signers only; no private-key logging/persistence; no `.env.local` loading.
- Ledger hooks: confirmed `usdc_withdrawal_broadcast` -> `confirm_usdc_withdrawal`; terminal failure -> `fail_usdc_withdrawal` (idempotent RPCs).
- Migration: `supabase/migrations_pending/20261212000007_chain_tx_worker_phase3.sql` (claim RPC + `marked_processing` event + worker-only RPC grants). Applied to local Docker Supabase only (not remote). **Migration file itself does NOT widen chain/confirmation constraints** (keeps 84532-only / confirmations>=2). A separate manual local-only SQL alteration was applied to the local Docker DB for Anvil (31337/1337, confirmations>=1) and must NEVER be applied to staging/prod.

Local setup/run (local only):
1. Local Docker Supabase running (`http://127.0.0.1:54321`).
2. Env: `SIGNING_WORKER_ALLOW_LOCAL=true`, `SIGNING_WORKER_RPC_URL=http://127.0.0.1:8545` (loopback required; smokes use 18546), `SIGNING_WORKER_CHAIN_ID=31337` or `84532` (the DB stores 84532; a loopback RPC is still mandatory), `SUPABASE_URL=http://127.0.0.1:54321`, `SUPABASE_SERVICE_ROLE_KEY=<local>`, `SIGNING_WORKER_ESCROW_ADDRESS=<local escrow>`, `SIGNING_WORKER_USDC_ADDRESS=<local usdc>`, `SIGNING_WORKER_TREASURY_PRIVATE_KEY=<local Anvil key>`, `SIGNING_WORKER_ESCROW_ADMIN_PRIVATE_KEY=<local Anvil key>`, `SIGNING_WORKER_CONFIRMATIONS=12`.
3. Unit tests: `npm run test:signing-phase3`.
4. Real local integration smoke (runner+DB+Anvil+receipt+event+DB status+duplicate no-resubmit+ledger idempotency): `SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=<local> npx tsx scripts/phase3-anvil-worker-smoke.mjs`.
5. Optional loop: `npx tsx backend/signing/worker/local-anvil-worker.ts`.

Verification evidence (Phase 3, local): `npm run typecheck` pass; `npm run lint` pass; `npm run test:signing-phase3` pass (14/14); `npm test` pass; `forge test` pass (22/22); `npm run build` pass; smoke script pass (confirmed tx + `CompetitionCreated` + intent `confirmed` + duplicate outcome `confirmed` with 1 submitted event + `confirm_usdc_withdrawal` idempotent / 1 journal row).

## 7. Phase 4 Status (Application Control-Plane Integration — Local Anvil only)

Implemented (local-only; no prod/staging; no Base Sepolia/Mainnet):
- Control-plane service (`backend/signing/control-plane.ts`): builds deterministic idempotent admin tx intents (`escrow_create_competition` fixed & flexible stake, `escrow_fund_prize_pool`, `escrow_settle_competition`, `escrow_cancel_competition`, `escrow_claim_platform_fee`), validates via `validateRelayerTxIntent` with local `PolicyContext`, forwards `PolicyContext` + `confirmationsRequired: 12` (DB requires >= 12) to `createIntentRecord`, and explicitly rejects non-admin/user-signed kinds (`escrow_refund_entry`, `escrow_claim_prize`, `escrow_enter_competition`, `erc20_approve`, `usdc_transfer`).
- Fail-closed local guards: requires `SIGNING_CONTROL_PLANE_ALLOW_LOCAL=true`, local app env (refuses `NODE_ENV=production`, `APP_ENV=production|staging`, `VERCEL`/`VERCEL_ENV`), and chain IDs `31337`/`1337`, plus `84532` only when `SIGNING_WORKER_RPC_URL` is loopback (the schema stores 84532); `8453` is always refused.
- Admin server actions (`backend/admin/tx-intent-actions.ts`): auth + `authorizeFinancialAdmin` on all actions; `super_admin` enforced for settlement; `admin_selected` winner approval required and settlement plan frozen via `prepareEscrowSettlementForCompetition()` before settlement intent creation; `CANCEL` confirmation required for cancel intents (contract cancellation unlocks pull-based 100% participant `claimRefund`, 0% fee); decimal `min_entry_stake`/`max_entry_stake` (`NUMERIC(12,6)`) converted safely to base units; best-effort `admin_audit_logs` entry. **No signing or tx broadcast occurs in Next.js.**
- Safe requeue control (`requeueRetryableAdminTxIntent` / `requeueRetryableIntentRecord` / `requeueRetryableTxIntentAction`): allows requeuing ONLY `retryable_failed` intents with `tx_hash IS NULL` and `attempt_count < max_attempts` (atomic conditional DB update + `retry_scheduled` audit event). Never requeues intents that already have a `tx_hash` or terminal/confirmed status.
- Admin UI: `/admin/tx-intents` dashboard (`src/app/admin/tx-intents/page.tsx`) + nav link (`src/components/admin/admin-nav.tsx`) + local-only control-plane panel on `/admin/competitions` (`src/app/admin/competitions/page.tsx`).
- Local E2E smoke: `SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=<local> npx tsx scripts/phase4-anvil-control-plane-smoke.mjs` exercises real `createAdminChainTxIntent` -> local Docker Supabase `chain_tx_intents` -> duplicate reuse -> Phase 3 `runWorkerOnce` on local Anvil (`create`, `fund`, `cancel`, event verification) + safe requeue guard, and cleans up its synthetic smoke rows.

Gaps/not claimed: no staging/prod/real-network execution; no KMS/HSM/MPC provider or Phase 5 key management; no paid entries or withdrawals enabled; the hosted `workers/treasury-signer` is Anvil-proven only, ships disabled and undeployed; real Sepolia keys/keystore passwords are unavailable. Database constraints (`chain_id=84532`, `confirmations_required>=12`) are enforced in migration sources and the local smokes align to them.

## 8. Hosted Treasury Signer (implemented, not deployed)

`workers/treasury-signer` signs only `usdc_transfer` / `platform_treasury` withdrawals on chain 84532. HMAC-protected `POST /run`, cron every 2 minutes, `TREASURY_WORKER_ENABLED` and `TREASURY_WORKER_PAUSE` kill switches, 1,000 USDC hard cap, linked-withdrawal validation, 12 confirmations and exactly-once ledger finalize. Evidence: 25/25 unit tests and 9/9 `scripts/hosted-treasury-signer-anvil-smoke.mjs`. Deployment, secrets, monitoring and rotation remain Phase 5. See `workers/treasury-signer/README.md`.
