# Custodial Inbuilt USDC Wallet Architecture & Security Audit

> **Status:** Architecture specification & security audit only. Real-money deposits, paid competition entries, and USDC withdrawals remain **DISABLED**. No smart contracts are deployed and no plaintext private keys exist in this repository.

---

## 1. Current Implementation Audit

| Component | Current State | Custodial Readiness |
|---|---|---|
| `public.wallet_accounts` | 1:1 per user (`provider`, `address`, `chain_id`, `status`) | Schema only; no deposit address derivation or HSM/KMS signer. |
| `public.fp_wallets` / `fp_ledger` | Production-ready append-only FP ledger (700 FP starting budget) | Strictly for Fantasy Points — **must never be reused for USDC**. |
| `public.points_wallets` / `points_ledger` | Production-ready performance points ledger | Strictly for leaderboard scores — **must never be reused for USDC**. |
| `public.competition_prize_contributions` | Schema ready (`admin_wallet_address`, `tx_hash`, `verification_status`) | No on-chain receipt verifier wired yet. |
| `contracts/src/CompetitionManager.sol` | Prototype skeleton with Critical security flaws (see `docs/CONTRACT_SECURITY_REVIEW.md`) | **UNSAFE** — do not deploy. |
| `src/lib/wagmi.ts` | Read-only HTTP transport for Base Sepolia (`84532`) + `USDC_ABI` | Sufficient for read-only receipt/log verification; no signing custody. |

---

## 2. Target Custodial Inbuilt USDC Wallet Architecture

Users interact with Crypto Fantasy League via Supabase Auth without installing MetaMask. All USDC accounting uses **integer base units (`BIGINT` / `NUMERIC(38,0)`, 6 decimals: `1 USDC = 1_000_000`)**.

### 2.1 Double-Entry Immutable Ledger & Internal Accounts
Create a dedicated, strictly isolated USDC ledger schema:
- **`usdc_accounts`**:
  - `id UUID PRIMARY KEY`
  - `account_type TEXT CHECK (account_type IN ('user_available','user_reserved','competition_entry_pool','competition_admin_pool','platform_fee_treasury','withdrawal_pending','external_chain_settlement'))`
  - `owner_user_id UUID REFERENCES profiles(id)` (nullable for system/competition accounts)
  - `competition_id UUID REFERENCES competitions(id)` (nullable)
  - `balance_base_units BIGINT NOT NULL DEFAULT 0 CHECK (balance_base_units >= 0)` (except `external_chain_settlement` contra account)
- **`usdc_journal_entries`** (immutable header) + **`usdc_ledger_lines`** (append-only `BEFORE UPDATE OR DELETE` trigger):
  - Every financial event posts a balanced journal entry where `SUM(debit) == SUM(credit)` (zero-sum double-entry invariant).
  - Mandatory `idempotency_key TEXT UNIQUE` and per-account `pg_advisory_xact_lock` + `FOR UPDATE` row locks.

### 2.2 Core Money Flows
1. **Verified Base Deposits (Inbound):**
   - Each user receives a unique deterministic **deposit address** (derived via HD-wallet `xpub` from a KMS/HSM-backed root key, or a CREATE2 smart-account sweep address — **never** storing raw private keys in Postgres or Vercel env vars).
   - A server-side **Deposit Watcher** polls Base `Transfer(from, to, value)` logs for the official USDC contract (`0x036CbD53842c5426634e7929541eC2318f3dCF7e` on Base Sepolia; `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` on Base Mainnet when approved).
   - Require `>= 12` block confirmations (finality safety) + verify `tx_hash` + `log_index` uniqueness (`UNIQUE(chain_id, tx_hash, log_index)`) to prevent replay/double-credit.
   - Journal entry: `DEBIT external_chain_settlement` / `CREDIT user_available`.
   - **0% platform fee on deposits.**

2. **Competition Entry Reservations (Available → Reserved → Pool):**
   - On `join_competition` (when paid mode is eventually enabled):
     - Atomic Postgres transaction checks `user_available >= entry_fee`.
     - Moves `entry_fee` from `user_available` → `user_reserved` (or directly splits on lock: `95%` to `competition_entry_pool`, `5%` to `platform_fee_treasury`).
   - If competition is cancelled: reverse `100%` of `entry_fee` (including the 5% fee) back to `user_available`.

3. **Admin Prize Pool Contributions:**
   - Authorized admin sends USDC from their wallet to the designated treasury/escrow address.
   - Server verifies the on-chain `Transfer` receipt (`from == admin_wallet_address`, `to == treasury_address`, `confirmations >= 12`), inserts into `competition_prize_contributions` with `verification_status = 'verified_onchain'`, and credits `competition_admin_pool` at **0% platform fee**.

4. **Verified Prize Credits (Settlement):**
   - After competition scoring finalizes and passes tie-splitting calculation (`src/lib/prize-pool.ts`), a `super_admin`-authorized settlement job verifies `SUM(payouts) <= competition_entry_pool + competition_admin_pool`, then atomically credits each winner's `user_available` balance in a single idempotent journal transaction.

5. **Withdrawal Requests & On-Chain Confirmations:**
   - User submits withdrawal `(destination_address, amount_base_units)` with MFA/OTP step-up verification.
   - Atomic DB transaction moves `amount` from `user_available` → `withdrawal_pending` and creates a `usdc_withdrawals` row (`status = 'queued'`).
   - An isolated **Signing Worker** (NOT the Next.js web server!) evaluates velocity/fraud limits, signs the ERC-20 `transfer` via KMS/HSM/MPC, broadcasts to Base, and records `tx_hash`.
   - Once confirmed on-chain (`status = 1`, `>= 12` confirmations), the ledger debits `withdrawal_pending` and credits `external_chain_settlement`. If permanently reverted/failed before broadcast, funds are refunded from `withdrawal_pending` → `user_available`.

### 2.3 Treasury Reconciliation & Fraud Controls
- **Continuous Solvency Invariant (automated cron/alert):**
  $$\text{On-Chain Treasury USDC Balance} \ge \sum \text{user\_available} + \sum \text{user\_reserved} + \sum \text{competition\_pools} + \sum \text{withdrawal\_pending}$$
  Any discrepancy immediately pauses automated withdrawals (`circuit_breaker = true`) and alerts Super Admins.
- **Rate Limits & Fraud Controls:**
  - Per-user daily/hourly withdrawal caps, minimum withdrawal threshold, cooldown after password/email/MFA change (24–48h), destination address allowlisting/verification, and manual Super Admin approval for large withdrawals.

---

## 3. Unresolved Security, Custody & Cost Limitations

> **Critical Warning:** Free-tier web infrastructure (**Supabase Free + Vercel Hobby + Public RPC**) **CANNOT** safely provide production custodial signing on its own.

| Requirement | Why Free-Tier Alone Is Insufficient | Required Solution & Cost Reality |
|---|---|---|
| **Signing Key Custody (HSM / KMS / MPC)** | Storing a hot-wallet private key in Vercel env vars or Postgres means any single leaked env var or compromised serverless function drains 100% of user funds. | **AWS KMS / GCP Cloud KMS** (~$1/key/mo + tiny API fee), **Turnkey / Fireblocks / Privy Server Wallets** (paid tiers), or **Safe multisig** (free contract, manual human sign-off for treasury sweeps). |
| **Isolated Withdrawal Signer** | Vercel Hobby serverless functions have short timeouts, shared egress IPs, and no private VPC isolation. | Dedicated low-cost worker VM/container or KMS-backed signing service with IP/policy restrictions and strict withdrawal caps. |
| **Reliable RPC & Event Indexing** | Public Base RPC (`https://sepolia.base.org` / `https://mainnet.base.org`) aggressively rate-limits `eth_getLogs` and drops long-range filters. | Alchemy / QuickNode / Infura free tier (generous for testnet/early MVP) with fallback RPC + cursor-based block checkpointing in Postgres. |
| **Regulatory / Legal Compliance** | Holding custodial user USDC on Base Mainnet may trigger money-transmitter / VASP / gaming-contest legal obligations depending on jurisdiction. | Legal review required before enabling real-money Base Mainnet custody. |
| **Independent Security Audit** | Custom custody + withdrawal logic carries high financial loss risk. | External security audit + Base Sepolia bug-bash before any real-value mainnet launch. |
