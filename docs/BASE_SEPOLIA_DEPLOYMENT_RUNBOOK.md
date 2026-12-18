# Base Sepolia Staging Deployment & Verification Runbook

- **Network:** Base Sepolia ONLY (`chainId = 84532`)
- **Native USDC Token:** `0x036CbD53842c5426634e7929541eC2318f3dCF7e` (`6` decimals, `symbol = USDC`)
- **Escrow Contract:** `contracts/src/CompetitionEscrow.sol` (`CompetitionEscrow_v1`)
- **Pending Staging Migration:** `supabase/migrations_pending/20261209000002_base_sepolia_custodial_usdc.sql`
- **Status:** **PREPARATION PACKAGE ONLY — NOT DEPLOYED / NOT APPLIED** (awaiting explicit owner approval and missing credentials/infrastructure)

---

## 1. Strict Security & Environment Guardrails

1. **Base Sepolia Only (`84532`):** Base Mainnet (`8453`) is blocked in `contracts/foundry.toml`, `DeployCompetitionEscrow.s.sol`, `ConfigureEscrowRoles.s.sol`, `src/lib/escrow-abi.ts`, `backend/escrow/client.ts`, `backend/custodial-usdc/watcher.ts`, `backend/custodial-usdc/signer.ts`, and `20261209000002_base_sepolia_custodial_usdc.sql`.
2. **Native Base Sepolia USDC Only:** `0x036CbD53842c5426634e7929541eC2318f3dCF7e` with `decimals() == 6` is validated on-chain before deployment, before deposit scanning, and inside PostgreSQL constraints/RPCs.
3. **Production Isolation:** Production Supabase (linked in `supabase/.temp/project-ref`) and Vercel `Production` environment variables MUST NOT be modified. Paid competitions remain disabled in production (`join_competition` rejects `entry_fee > 0`).
4. **Zero Private Key Exposure:** Never put a deployer private key, mnemonic, or `SUPABASE_SERVICE_ROLE_KEY` in `NEXT_PUBLIC_*`, `.env*` committed to git, or Vercel frontend bundles. Sign Foundry broadcasts via an encrypted Foundry keystore (`cast wallet import`) or hardware wallet (`--ledger` / `--trezor`).
5. **Fail-Closed Custodial Withdrawals:** `ProductionFailClosedSigner` (`backend/custodial-usdc/signer.ts`) and `usdc_withdrawals.status DEFAULT 'signing_disabled'` remain active until an isolated KMS/HSM/MPC signing worker is provisioned.

---

## 2. Missing Credentials & Infrastructure Required Before Execution

| Item | Purpose | Where Stored |
|---|---|---|
| **Separate Staging Supabase Project** | Isolated staging DB (`STAGING_SUPABASE_URL`, `STAGING_SUPABASE_PUBLISHABLE_KEY`, `STAGING_SUPABASE_SERVICE_ROLE_KEY`, `STAGING_DATABASE_URL`) | Supabase Dashboard + Vercel **Preview** env only |
| **Dedicated Base Sepolia RPC** | Reliable `eth_getLogs` & deployment (`BASE_SEPOLIA_RPC_URL` from Alchemy/Infura/QuickNode) | Local shell (deploy) + Vercel **Preview** server-only env |
| **Base Sepolia Deployer Wallet** | Encrypted Foundry keystore (`cast wallet import base-sepolia-deployer --interactive`) or Ledger, funded with `>= 0.02` Base Sepolia ETH | Local encrypted keystore / hardware wallet ONLY |
| **`ESCROW_SUPER_ADMIN` Address** | Base Sepolia Safe multisig (`https://app.safe.global` on Base Sepolia) or hardware wallet (`ALLOW_EOA_SUPER_ADMIN=true`) | Local shell env during deploy |
| **`PLATFORM_FEE_RECIPIENT` Address** | Distinct Base Sepolia treasury address (must not equal `ESCROW_SUPER_ADMIN` or USDC) | Local shell env during deploy |
| **Optional Operational Role Addresses** | `ESCROW_COMPETITION_ADMIN`, `ESCROW_SETTLER`, `ESCROW_PAUSER` (for role separation) | Local shell env during role init |
| **`BASESCAN_API_KEY`** | Etherscan V2 API key for BaseScan Sepolia contract source verification (`chainid=84532`) | Local shell env only |
| **Testnet E2E Wallets & Funds** | 3 Base Sepolia test wallets (`TEST_ADMIN`, `TEST_PLAYER1`, `TEST_PLAYER2`) funded with Base Sepolia ETH + Circle Faucet native USDC (`https://faucet.circle.com/`) | Local ephemeral shell only during Step 6–13 |
| **Staging `DEPOSIT_WATCHER_SECRET`** | Random 32-byte server-only secret for watcher cron authentication | Vercel **Preview** server-only env + worker secret |

---

## 3. Staging Supabase Setup Instructions

1. In Supabase Dashboard, create a **new, separate project** (e.g. `crypto-fantasy-league-staging`) in the same Postgres major version (`17`, matching `supabase/config.toml`).
2. Record its project ref (`<STAGING_REF>`), API URL (`https://<STAGING_REF>.supabase.co`), Publishable/Anon key, Service Role key, and direct Postgres connection string (`STAGING_DATABASE_URL`).
3. **Verify isolation:** Confirm `<STAGING_REF>` does NOT match the production ref currently stored in `supabase/.temp/project-ref`.
4. Configure Staging Supabase Auth Dashboard:
   - **URL Configuration:** Set Site URL to the Vercel Preview staging domain and add `/auth/callback` and `/auth/confirm` redirect URLs.
   - **Multi-Factor Auth:** Enable TOTP (`enroll_enabled = true`, `verify_enabled = true`) so AAL2 withdrawal gating works end-to-end.
   - **Email / OTP:** Enable 6-digit email confirmations.
5. Apply existing baseline migrations (`supabase/migrations/20241203000000` through `20261209000001`) to **staging only** using `--db-url "$STAGING_DATABASE_URL"` (NEVER run `supabase db push` while linked to production!).

---

## 4. Migration Review & Dry-Run

Run the read-only static dry-run validator before touching staging:

```bash
node scripts/base-sepolia-migration-dryrun.mjs
```

### Summary of `supabase/migrations_pending/20261209000002_base_sepolia_custodial_usdc.sql`
- **Strictly additive (`BEGIN; ... COMMIT;`):** Creates 10 new tables (`usdc_accounts`, `usdc_journal_entries`, `usdc_ledger_lines`, `usdc_deposit_events`, `usdc_chain_cursors`, `usdc_withdrawals`, `usdc_deposit_addresses`, `escrow_transactions`, `competition_settlements`, `competition_prize_claims`) with zero destructive DDL on existing tables.
- **Chain & Token Enforcement:** `CHECK (chain_id = 84532)` across tables/RPCs; `CHECK (lower(token_address) = '0x036cbd53842c5426634e7929541ec2318f3dcf7e')`; `CHECK (confirmations >= 12)`.
- **Security:** RLS enabled on all 10 tables; append-only `BEFORE UPDATE OR DELETE` triggers on `usdc_journal_entries` & `usdc_ledger_lines`; all 6 financial mutation RPCs revoked from `PUBLIC, anon, authenticated` and granted exclusively to `service_role`.
- **Fail-Closed Guardrails:** `usdc_withdrawals.status` defaults to `'signing_disabled'`, requires `p_mfa_verified IS TRUE`, and `join_competition` remains untouched (paid competitions stay blocked in production).

---

## 5. Vercel Preview (Staging) Configuration Matrix

Scope **ALL** staging variables strictly to Vercel **Preview** (or a dedicated staging branch preview). **NEVER** modify Vercel **Production** environment variables.

| Variable | Scope | Client/Server | Value / Notes |
|---|---|---|---|
| `NEXT_PUBLIC_APP_URL` | Preview only | Public | Staging Preview URL |
| `NEXT_PUBLIC_SUPABASE_URL` | Preview only | Public | `https://<STAGING_REF>.supabase.co` (NEVER prod) |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Preview only | Public | Staging publishable key |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Preview only | Public | Staging anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Preview only | **Server-only** | Staging service role key |
| `NEXT_PUBLIC_CHAIN_ID` | Preview only | Public | `84532` |
| `NEXT_PUBLIC_RPC_URL` | Preview only | Public | `https://sepolia.base.org` (no API key in browser) |
| `BASE_SEPOLIA_RPC_URL` | Preview only | **Server-only** | Dedicated Alchemy/Infura Base Sepolia RPC URL |
| `NEXT_PUBLIC_BLOCK_EXPLORER_URL` | Preview only | Public | `https://sepolia.basescan.org` |
| `NEXT_PUBLIC_USDC_ADDRESS` | Preview only | Public | `0x036CbD53842c5426634e7929541eC2318f3dCF7e` |
| `NEXT_PUBLIC_USDC_DECIMALS` | Preview only | Public | `6` |
| `NEXT_PUBLIC_COMPETITION_ESCROW_ADDRESS` | Preview only | Public | Deployed Base Sepolia `CompetitionEscrow` address |
| `COMPETITION_ESCROW_ADDRESS` | Preview only | **Server-only** | Same deployed Base Sepolia `CompetitionEscrow` address |
| `ESCROW_DEPLOYMENT_BLOCK` | Preview only | **Server-only** | Deployment tx block number (for watcher start cursor) |
| `DEPOSIT_WATCHER_MIN_CONFIRMATIONS` | Preview only | **Server-only** | `12` (hard minimum floor is 12) |
| `DEPOSIT_WATCHER_SECRET` | Preview only | **Server-only** | Random 32-byte hex secret |
| `NEXT_PUBLIC_ENABLE_MAINNET` | Preview only | Public | `false` |
| `NEXT_PUBLIC_ENABLE_TESTNET` | Preview only | Public | `true` |
| `NEXT_PUBLIC_DEMO_MODE` | Preview only | Public | `false` |

> **NEVER put `DEPLOYER_PRIVATE_KEY`, `TEST_*_PRIVATE_KEY`, `BASESCAN_API_KEY`, or any signing private key into Vercel!**

---

## 6. Exact Execution Commands (RUN ONLY AFTER EXPLICIT APPROVAL)

### Pre-Execution: Import Encrypted Deployer Keystore & Run Preflight
```bash
# 1. Import Base Sepolia deployer key into encrypted local Foundry keystore (never plaintext env)
cast wallet import base-sepolia-deployer --interactive

# 2. Export NON-SECRET deployment & staging variables in local shell
export BASE_SEPOLIA_RPC_URL="https://base-sepolia.g.alchemy.com/v2/<YOUR_KEY>"
export BASESCAN_API_KEY="<YOUR_ETHERSCAN_V2_KEY>"
export DEPLOYER_ADDRESS="0x<YOUR_DEPLOYER_PUBLIC_ADDRESS>"
export ESCROW_SUPER_ADMIN="0x<YOUR_BASE_SEPOLIA_SAFE_ADDRESS>"
export PLATFORM_FEE_RECIPIENT="0x<YOUR_FEE_RECIPIENT_ADDRESS>"
export STAGING_SUPABASE_URL="https://<STAGING_REF>.supabase.co"
export STAGING_SUPABASE_SERVICE_ROLE_KEY="<STAGING_SERVICE_ROLE_KEY>"
export STAGING_DATABASE_URL="postgresql://postgres:<STAGING_DB_PASSWORD>@db.<STAGING_REF>.supabase.co:5432/postgres"

# Optional dedicated operational role addresses:
export ESCROW_COMPETITION_ADMIN="0x<STAGING_COMP_ADMIN_ADDRESS>"
export ESCROW_SETTLER="0x<STAGING_SETTLER_ADDRESS>"
export ESCROW_PAUSER="0x<STAGING_PAUSER_ADDRESS>"

# 3. Run read-only preflight & migration dry-run (must pass 100% before proceeding)
node scripts/base-sepolia-preflight.mjs
node scripts/base-sepolia-migration-dryrun.mjs
```

### Step 1 — Deploy `CompetitionEscrow` on Base Sepolia (`84532`)
```bash
# Dry-run simulation first (no broadcast):
forge script script/DeployCompetitionEscrow.s.sol:DeployCompetitionEscrow \
  --root contracts \
  --rpc-url "$BASE_SEPOLIA_RPC_URL" \
  --chain-id 84532 \
  --account base-sepolia-deployer \
  --sender "$DEPLOYER_ADDRESS" \
  -vvvv

# Actual broadcast + BaseScan Sepolia verification (ONLY after explicit approval):
forge script script/DeployCompetitionEscrow.s.sol:DeployCompetitionEscrow \
  --root contracts \
  --rpc-url "$BASE_SEPOLIA_RPC_URL" \
  --chain-id 84532 \
  --account base-sepolia-deployer \
  --sender "$DEPLOYER_ADDRESS" \
  --broadcast \
  --verify \
  --verifier etherscan \
  --verifier-url "https://api.etherscan.io/v2/api?chainid=84532" \
  --etherscan-api-key "$BASESCAN_API_KEY" \
  -vvvv

# Capture deployed address & block from Foundry broadcast output:
export COMPETITION_ESCROW_ADDRESS="0x<DEPLOYED_ESCROW_ADDRESS>"
export ESCROW_DEPLOYMENT_BLOCK="<DEPLOYMENT_BLOCK_NUMBER>"
```

### Step 2 — Verify Contract on BaseScan Sepolia (if not already verified during broadcast)
```bash
CONSTRUCTOR_ARGS=$(cast abi-encode "constructor(address,address,address)" \
  0x036CbD53842c5426634e7929541eC2318f3dCF7e \
  "$PLATFORM_FEE_RECIPIENT" \
  "$ESCROW_SUPER_ADMIN")

forge verify-contract \
  --root contracts \
  --chain-id 84532 \
  --verifier etherscan \
  --verifier-url "https://api.etherscan.io/v2/api?chainid=84532" \
  --etherscan-api-key "$BASESCAN_API_KEY" \
  --constructor-args "$CONSTRUCTOR_ARGS" \
  --watch \
  "$COMPETITION_ESCROW_ADDRESS" \
  src/CompetitionEscrow.sol:CompetitionEscrow
```

### Step 3 — Initialize Required Operational Roles & Run Post-Deploy Checks
```bash
# Option A (Safe multisig ESCROW_SUPER_ADMIN — recommended): generate exact Safe Transaction Builder calldata
SAFE_CALLDATA_ONLY=true forge script script/ConfigureEscrowRoles.s.sol:ConfigureEscrowRoles \
  --root contracts \
  --rpc-url "$BASE_SEPOLIA_RPC_URL" \
  --chain-id 84532 \
  -vv

# Option B (Hardware/EOA ESCROW_SUPER_ADMIN in staging): broadcast role grants directly
SAFE_CALLDATA_ONLY=false forge script script/ConfigureEscrowRoles.s.sol:ConfigureEscrowRoles \
  --root contracts \
  --rpc-url "$BASE_SEPOLIA_RPC_URL" \
  --chain-id 84532 \
  --account base-sepolia-super-admin \
  --broadcast \
  -vv

# Run automated post-deployment verification (bytecode, USDC 6 decimals, fee recipient, role matrix, deployer zero-privilege, BaseScan ABI):
node scripts/base-sepolia-postdeploy-check.mjs
```

### Step 4 — Apply Baseline Migrations + Pending Migration `20261209000002` to Staging Supabase ONLY
```bash
# First verify psql connects to STAGING (not production) and inspect current tables:
psql "$STAGING_DATABASE_URL" -c "SELECT current_database(), inet_server_addr();"

# Apply all baseline migrations (if fresh staging DB) in lexicographical order:
for f in supabase/migrations/*.sql; do
  echo "Applying baseline: $f"
  psql "$STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 -f "$f"
done

# Apply staging custodial USDC & escrow reconciliation migration:
psql "$STAGING_DATABASE_URL" -v ON_ERROR_STOP=1 \
  -f supabase/migrations_pending/20261209000002_base_sepolia_custodial_usdc.sql
```

### Step 5 — Configure Staging Vercel Preview & Verify Deposit Watcher Dry-Run
```bash
# Set Vercel Preview-scoped env vars (repeat per variable in Section 5, strictly targeting `preview` ONLY):
vercel env add NEXT_PUBLIC_COMPETITION_ESCROW_ADDRESS preview
vercel env add COMPETITION_ESCROW_ADDRESS preview
vercel env add ESCROW_DEPLOYMENT_BLOCK preview
vercel env add BASE_SEPOLIA_RPC_URL preview
vercel env add DEPOSIT_WATCHER_MIN_CONFIRMATIONS preview
vercel env add DEPOSIT_WATCHER_SECRET preview

# Dry-run the Base Sepolia deposit watcher + treasury reconciliation against staging:
node scripts/base-sepolia-deposit-watcher.mjs --dry-run --start-block "$ESCROW_DEPLOYMENT_BLOCK"
```

### Steps 6–13 — Fund Test Wallets & Execute Real Base Sepolia End-to-End Lifecycle
```bash
# Step 6: Fund TEST_ADMIN, TEST_PLAYER1, TEST_PLAYER2 with:
# - Base Sepolia ETH (Coinbase CDP / Alchemy Base Sepolia faucet: >= 0.01 ETH each)
# - Base Sepolia native USDC (https://faucet.circle.com/ -> Base Sepolia: >= 5 USDC TEST_ADMIN, >= 2 USDC each player)
# Ensure TEST_ADMIN holds COMPETITION_ADMIN_ROLE and SETTLER_ROLE on CompetitionEscrow.

# Steps 7-13: Run real Base Sepolia E2E lifecycle (requires explicit --confirm-base-sepolia):
node scripts/base-sepolia-e2e-lifecycle.mjs --confirm-base-sepolia

# Run live Deposit Watcher + Reconciliation cycle to confirm cursor persistence and solvency delta >= 0:
node scripts/base-sepolia-deposit-watcher.mjs --start-block "$ESCROW_DEPLOYMENT_BLOCK"
```

### Step 13 Database & On-Chain Audit Queries (Staging Only)
```bash
psql "$STAGING_DATABASE_URL" -c "
  SELECT id, entry_type, tx_hash, chain_id, created_at FROM public.usdc_journal_entries ORDER BY created_at DESC LIMIT 10;
  SELECT tx_hash, log_index, amount_base_units, confirmations, recipient_user_id FROM public.usdc_deposit_events ORDER BY created_at DESC LIMIT 10;
  SELECT tx_type, tx_hash, status, block_number FROM public.escrow_transactions ORDER BY created_at DESC LIMIT 15;
  SELECT competition_id, escrow_competition_id, result_hash, total_distributed_base_units, platform_fee_base_units, status, settlement_tx_hash FROM public.competition_settlements ORDER BY created_at DESC LIMIT 5;
  SELECT competition_id, winner_address, amount_base_units, status, claim_tx_hash FROM public.competition_prize_claims ORDER BY created_at DESC LIMIT 5;
"
```
