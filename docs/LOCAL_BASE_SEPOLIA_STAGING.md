# Local Base Sepolia Staging (Docker + Supabase CLI)

Isolated **local-only** staging for Crypto Fantasy League. Uses local Supabase (Docker/Postgres) + **real Base Sepolia** (`chainId=84532`) RPC for on-chain reads. No hosted Supabase project, no production changes, no paid services.

## Safety invariants
- **Never** run `supabase db push` / any remote migration command.
- **Never** change `supabase/.temp/project-ref` (production link must remain intact).
- **Never** modify production DB records / Vercel / deploy contracts / broadcast txs.
- `.env.local` (production/local dev values) is **not overwritten** by this setup.
- Keep MetaMask Embedded Wallets disabled; Supabase Auth remains the auth system.

## Prerequisites
- Docker Desktop installed and running.
- Supabase CLI available via `npx -y supabase@latest ...` (or install globally).
- Foundry (`cast`, `anvil`, `forge`) for local EVM tests.

## Start / Stop / Inspect

```bash
# Start local Supabase (uses supabase/config.toml; Docker required)
npx -y supabase@latest start

# Inspect status and local endpoints/keys (local-only values)
npx -y supabase@latest status
npx -y supabase@latest status -o env

# Stop (keeps local DB data/volumes)
npx -y supabase@latest stop

# Stop and delete local DB data (destructive to LOCAL container only)
npx -y supabase@latest stop --no-backup

# Inspect local Postgres directly (LOCAL container only)
docker exec -it supabase_db_crypto-fantasy-league psql -U postgres -d postgres
```

## Reset local DB (LOCAL ONLY, destructive to local data)
```bash
# Rebuilds local DB from local migrations in supabase/migrations/ (LOCAL ONLY).
# Do NOT use db push. Do NOT use --linked.
npx -y supabase@latest db reset --local
```

## Apply the pending USDC wallet/escrow migration (LOCAL ONLY)

The pending migration is:
`supabase/migrations_pending/20261209000002_base_sepolia_custodial_usdc.sql`

It depends on existing baseline tables/functions (`public.profiles`, `public.competitions`, `auth.users`, `pgcrypto`) already present in local baseline migrations.

```bash
# Verify you are targeting the LOCAL Supabase container (not production)
npx -y supabase@latest status
docker ps --format "{{.Names}}\t{{.Status}}" | grep supabase_db_

# Apply pending migration to LOCAL Postgres container ONLY (explicit local target)
docker exec -i supabase_db_crypto-fantasy-league \
  psql -v ON_ERROR_STOP=1 -U postgres -d postgres \
  < supabase/migrations_pending/20261209000002_base_sepolia_custodial_usdc.sql

# Verify objects exist locally
docker exec supabase_db_crypto-fantasy-league psql -U postgres -d postgres -t -A -c \
  "select table_name from information_schema.tables where table_schema='public' and table_name like 'usdc_%' order by 1;"
```

## Run local DB + Anvil E2E test (LOCAL ONLY)
```bash
# Runs local PostgreSQL + local Anvil (chainId 84532) E2E; applies the pending migration
# to the local disposable Postgres container as part of the test harness.
node supabase/tests/custodial_usdc_db_anvil_e2e.mjs

# Optional: contract/local-anvil E2E
node scripts/local-anvil-e2e.mjs
```

## Configure local app env (do not overwrite .env.local)

Create a **new** local-only env file (e.g. `.env.local.staging`) and point the app to local Supabase + Base Sepolia. Do **not** copy production service keys into it; use values from `npx -y supabase@latest status -o env`.

Required local values:
```bash
# Local Supabase (from: npx -y supabase@latest status -o env)
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<local publishable/anon key from supabase status>
SUPABASE_URL=http://127.0.0.1:54321
SUPABASE_SERVICE_ROLE_KEY=<local service_role/secret key from supabase status>

# Real Base Sepolia (read-only / testnet)
NEXT_PUBLIC_CHAIN_ID=84532
NEXT_PUBLIC_RPC_URL=https://sepolia.base.org   # or a free Alchemy/Infura/QuickNode Base Sepolia RPC
NEXT_PUBLIC_USDC_ADDRESS=0x036CbD53842c5426634e7929541eC2318f3dCF7e
BASE_SEPOLIA_RPC_URL=https://sepolia.base.org
NEXT_PUBLIC_ENABLE_MAINNET=false

# In-app wallet (public key only; NEVER private key)
WALLET_HD_XPUB=<public xpub/xpub... only>
IN_APP_WALLET_PROVIDER=hd_xpub_ledger
```

Run Next.js with the local staging env (example):
```bash
# Copy/merge into a temporary local env file you control; do not overwrite .env.local.
# Then run:
npm run dev
```

## Base Sepolia RPC note
- The public RPC (`https://sepolia.base.org`) is sufficient for basic read-only checks and contract simulation.
- For the deposit watcher (`eth_getLogs` over block ranges), public RPCs can be rate-limited; prefer a **free** Base Sepolia RPC from Alchemy, Infura, QuickNode, or PublicNode when running the watcher.
- Do not activate paid plans/subscriptions.

## What this local staging proves
- Local Supabase schema + pending migration apply locally.
- Wallet address binding, deposit verification (`>=12` confirmations), replay prevention, MFA/overspend withdrawal guards, reserve/release/confirm, treasury solvency reconciliation, RLS/append-only ledger, flexible-stake competition reserve/confirm/prize/100% refund, and unified tx history (via local DB+Anvil E2E).
- Base Sepolia public RPC reachable for chain reads (`chainId=84532`).

## Free ($0/mo) Isolated Hosted Staging Strategy (Without Paid Upgrades)
Vercel-hosted previews **cannot** connect to `http://127.0.0.1:54321` and must **never** silently reuse production Supabase.

To test the hosted web app end-to-end with **zero paid subscriptions**:
1. **Isolated Staging Database + Auth ($0/mo):**
   - **Supabase Free Tier allows up to 2 active free projects per organization.** Create a second free Supabase project (`crypto-fantasy-league-staging`, 500 MB Postgres + full Supabase Auth, 6-digit OTP, TOTP MFA, and RLS).
   - *(If both free slots in your current org are already occupied, pause an unused non-prod project or create a separate free staging Supabase org — raw Postgres free tiers like Neon lack GoTrue/Supabase Auth and would break auth parity.)*
2. **Hosted Frontend Staging ($0/mo):**
   - Push a dedicated `staging` branch to GitHub so Vercel Hobby generates an isolated **Preview** deployment.
   - Configure all staging env vars (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `WALLET_HD_XPUB`, `NEXT_PUBLIC_COMPETITION_ESCROW_ADDRESS`, `COMPETITION_ESCROW_ADDRESS`, `BASE_SEPOLIA_RPC_URL`, `NEXT_PUBLIC_CHAIN_ID=84532`, `NEXT_PUBLIC_ENABLE_MAINNET=false`) strictly under Vercel **Preview** scope (never `Production`).
3. **Scheduled Workers ($0/mo):**
   - Cloudflare Workers Free Tier includes 100,000 requests/day and cron triggers.
   - Deploy `workers/market-data` (`--env staging`) and `workers/deposit-watcher` pointing at the Vercel Preview staging URL only after approval.
4. **Base Sepolia RPC ($0/mo):**
   - Free tiers from Alchemy, Infura, or QuickNode provide dedicated Base Sepolia (`84532`) RPC keys without paid plans (keeping public `https://sepolia.base.org` only as fallback).
