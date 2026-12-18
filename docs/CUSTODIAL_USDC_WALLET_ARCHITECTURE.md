# Custodial Inbuilt USDC Wallet Architecture (Phases 0-2 Updated)

> **Status:** Base Sepolia-only (84532). USDC native `0x036CbD53842c5426634e7929541eC2318f3dCF7e` (6 decimals). **Deposits/ledger: implemented design + local pending migrations. Withdrawals/paid entries/on-chain signing: DISABLED / FAIL-CLOSED. No keys stored.**

## 1. Components (current)
- **Identity:** Supabase Auth + `profiles` roles (`user/admin/super_admin`), server-side guards.
- **Receive wallet mapping:** `wallet_accounts` + `usdc_deposit_addresses` (1:1 per user). Current provider `hd_xpub_ledger` derives receive address from public xpub only (no private key). 
- **USDC ledger (source of financial truth):** `usdc_accounts`, `usdc_journal_entries`, `usdc_ledger_lines` (append-only), deposit/withdrawal/entry/refund RPCs. Integer base units (6 decimals).
- **Deposit watcher/verifier:** Base Sepolia RPC log verification (`Transfer`), confirmations >=12, idempotent by `(chain_id, tx_hash, log_index)`.
- **Escrow integration:** `CompetitionEscrow.sol` (5% fee on combined gross, 100% cancel refund, pull claims, AccessControl). Off-chain verifier/service code exists; on-chain actions require approved signer/worker.
- **Tx intent layer (Phase 1):** `chain_tx_intents` + `chain_tx_intent_events` (additive, service-role only, no secrets) for future relayer execution/audit/retries.
- **Signer adapter (Phase 2):** `backend/signing/*` fail-closed adapter + policy + intent store. No broadcast/signing.

## 2. Trust Boundaries
- Client never signs/custodies keys.
- App server enforces auth/policy and creates intents; cannot sign.
- DB stores public refs/hashes/metadata only.
- Isolated worker/KMS-HSM-MPC (future) is sole signing boundary.

## 3. Money / Tx Flows
### Deposit (active design)
On-chain USDC Transfer to user deposit address -> watcher verifies chain/token/recipient/confirmations/receipt -> atomic credit (`external_chain_settlement` debit, `user_available` credit) idempotently.

### Withdrawal (disabled)
User request -> policy + MFA + balance reservation (`user_available` -> `withdrawal_pending`) idempotently -> create tx intent. **No signing/broadcast** until approved worker/KMS. On confirmed tx: finalize debit pending / credit external. On failure: release reservation.

### Paid competition entry (disabled)
Reserve user stake in ledger -> create approve/enter intents (idempotent) -> worker signs/broadcasts as user participant wallet (future) -> verify `CompetitionEntered` event/args/confirmations -> confirm ledger move to pool/fee. On failure: refund/release reservation. Never debit available without verified outcome.

### Admin ops (disabled for on-chain execution)
Create/fund/settle/cancel/claim-fee/refund intents created only by authorized admins; executed by isolated admin/settler signer; DB finalized only after verified on-chain events.

## 4. Security Controls
- Chain pinned to Base Sepolia 84532; USDC pinned to native contract.
- Fail-closed signing/broadcast.
- Idempotency keys for intents/ledger operations/deposit replay keys.
- Service-role-only sensitive tables/RPCs; RLS enabled.
- No private keys/xprv/seeds/signed payloads/provider secrets in DB/logs/frontend.
- Solvency reconciliation required before crediting/operational actions.

## 5. Outstanding Blockers
- Provider-managed signable wallets (per-user + platform roles), isolated worker, KMS/HSM/MPC approval.
- Escrow deployment/role grants on Base Sepolia.
- Apply pending migrations to staging/prod only after approval.
- External audit before real value.
