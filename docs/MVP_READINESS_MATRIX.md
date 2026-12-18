# Crypto Fantasy League — MVP Readiness & Blocker Matrix

**Last updated:** 2026-12-12 (Phase 3 worker & Phase 4 admin control-plane: local Anvil only)  
**Target Blockchain:** Base Sepolia ONLY (`chainId: 84532`, native USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e`, 6 decimals)  
**Live Production Baseline:** Commit `4382ea9` (`https://crypto-fantasy-league-ten.vercel.app`) — **no production/DB/blockchain changes in this pass**

### Classification Legend (7 States)
1. **Implemented** — Production code/schema/contract written
2. **Locally tested** — Verified via Jest, Foundry unit/fuzz/invariant, or local Supabase PostgreSQL
3. **Verified on local blockchain** — Executed end-to-end on local Anvil EVM (`chainId 84532`)
4. **Verified on Base Sepolia** — Executed with real Base Sepolia transactions & retained tx hashes
5. **Awaiting external audit** — Requires independent third-party security review before real-value custody
6. **Awaiting infrastructure or credentials** — Requires external RPC/KMS/HSM/Safe or Base Sepolia test funds
7. **Awaiting explicit deployment approval** — Ready to deploy/apply only upon owner approval

| Requirement / Subsystem | Current Classification | Evidence / Remaining Blocker |
|---|---|---|
| **Auth, 4-Tier Roles & Founding Super Admin Protection** | 1. Implemented · 2. Locally tested · Live in prod (`4382ea9`) | `20261209000000` & `20261209000001` applied in prod; local Postgres tests |
| **Fantasy Game Engine (700 FP, `mcap_log_v2`, Squads, Blind Drafts, Scoring, Onboarding Guide)** | 1. Implemented · 2. Locally tested · Live in prod (`4382ea9`) | Jest + local Postgres tests; run `refresh_coin_fp_prices.mjs` & publish 1st weekly comp |
| **`CompetitionEscrow.sol` (`SafeERC20`, `AccessControl`, `ReentrancyGuard`, `Pausable`, `resultHash`, top-50% cutoff ties, 0 dust)** | 1. Implemented · 2. Locally tested · 3. Verified on local blockchain · 5. Awaiting external audit · 7. Awaiting explicit deployment approval | Foundry tests (incl. fuzz/invariant/reentrancy/malicious token) + Anvil E2E. **NOT deployed to Base Sepolia.** |
| **Foundry Base Sepolia Deployment Package (`DeployCompetitionEscrow.s.sol`, `escrow-abi.ts`)** | 1. Implemented · 2. Locally tested · 6. Awaiting infrastructure or credentials · 7. Awaiting explicit deployment approval | Needs Base Sepolia deployer ETH, Safe/hardware `ESCROW_SUPER_ADMIN`, `PLATFORM_FEE_RECIPIENT`, and `BASESCAN_API_KEY` |
| **Custodial USDC Double-Entry Schema, Escrow Sync Tables & RPCs (`20261209000002`)** | 1. Implemented · 2. Locally tested · 7. Awaiting explicit deployment approval | Quarantined in `supabase/migrations_pending/`; **NOT applied to production** |
| **Base Sepolia Deposit Verifier & Escrow Viem Client (`custodial-usdc.ts`, `backend/escrow/client.ts`)** | 1. Implemented · 2. Locally tested · 3. Verified on local blockchain · 6. Awaiting infrastructure or credentials | Verified on local Anvil; needs dedicated Base Sepolia RPC & deployed escrow for live Base Sepolia verification |
| **Phase 0 Secure Signing Architecture Docs (receive-only xpub limits + signable migration requirements)** | 1. Implemented · 2. Locally reviewed | `docs/SECURE_SIGNING_WORKER.md`, `docs/CUSTODIAL_USDC_WALLET_ARCHITECTURE.md`, `docs/IN_APP_WALLET_ARCHITECTURE.md` updated; xpub wallets explicitly receive-only (cannot sign escrow/withdrawal txs). |
| **Phase 1 Tx Intent Schema (additive, local-only)** | 1. Implemented · 2. Locally tested/applied to local Docker Supabase only · 7. Awaiting explicit deployment approval | Migration `supabase/migrations_pending/20261211000006_chain_tx_signing_intents.sql` applied to local `supabase_db_crypto-fantasy-league` only. Verified RLS enabled, service-role-only policies, REVOKE anon/authenticated, GRANT service_role, unique idempotency + indexes, status/role/chain/address/hash checks, wallet key-ref metadata columns + no-private-key check constraint. **NOT applied to staging/production.** |
| **Phase 2 Fail-Closed Signer/Policy/Intent Store (no provider, no broadcast)** | 1. Implemented · 2. Locally tested | `backend/signing/*` + `backend/custodial-usdc/signer.ts` (existing exports preserved). `src/lib/__tests__/signing-relayer-phase2.test.ts` covers fail-closed signing, invalid chain/contract/token rejection, spending limit, unauthorized signer, duplicate/idempotency, secret redaction. **No signing, no broadcast, no external provider integration.** |
| **Isolated Custodial Signing Worker / Admin Control Plane (Phases 3-4, Local Anvil Only)** | 1. Implemented (local-only) · 2. Locally tested · 3. Verified on local blockchain · 6. Awaiting infrastructure or credentials · 7. Awaiting explicit deployment approval | Phase 3 isolated worker (`backend/signing/worker/*`) and Phase 4 admin tx-intent control plane (`backend/signing/control-plane.ts`, `backend/admin/tx-intent-actions.ts`, `/admin/tx-intents`) verified end-to-end on local Anvil + local Docker Supabase only. Real-network signing/broadcast (Base Sepolia/Mainnet) remains fail-closed/disabled. Requires approved KMS/HSM/MPC provider, isolated production worker runtime, role-separated keys, and security audit. |
| **Paid Competition Entries / Withdrawals On-Chain Execution** | Disabled (fail-closed) · 6. Awaiting infrastructure or credentials · 7. Awaiting explicit deployment approval | `isPaidUsdcEntryEnabled()` remains false; no tx submission path enabled; no worker signing/broadcast. Requires deployed escrow, funded roles, signable wallets, audit/review. |
| **Wallet UI (Copy Deposit Address, MFA-Gated Withdrawal Form, Tx History) & Admin Financials** | 1. Implemented · 2. Locally tested · 7. Awaiting explicit deployment approval | Ready locally; gracefully displays honest unavailable/disabled states until migrations + approved signing worker are deployed. |
| **Base Mainnet Paid Competitions** | Disabled (Out of Scope for MVP) | Requires external audit, HSM custody, and legal/regulatory review |
