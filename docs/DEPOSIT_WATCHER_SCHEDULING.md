# Automatic Base Sepolia USDC Deposit Monitoring

## Architecture & Scheduling Strategy

The project hosts Next.js on Vercel (no `vercel.json` is configured, and Vercel Hobby limits Cron Jobs to once per day) and already uses a free-tier Cloudflare Worker (`workers/market-data/`) for minute-level scheduled jobs.

Automatic deposit monitoring follows the same zero-cost pattern:

```text
Cloudflare Worker Cron (workers/deposit-watcher, every 2 min)
  └─ POST /api/internal/deposit-watcher (header: x-deposit-watcher-secret)
       └─ backend/custodial-usdc/watcher.ts::runBaseSepoliaDepositWatcherCycle()
            ├─ 1. Verify chainId === 84532 & native Base Sepolia USDC (6 decimals)
            ├─ 2. Preflight solvency check (reconcile_usdc_treasury) -> halt (HTTP 503) if insolvent
            ├─ 3. Scan bounded eth_getLogs windows up to safeBlock = latest - 11 (>= 12 confirmations)
            ├─ 4. Verify receipt status === success & credit via credit_verified_usdc_deposit
            ├─ 5. Advance usdc_chain_cursors ONLY after each window succeeds
            └─ 6. Post-run solvency check (reconcile_usdc_treasury) -> alert (HTTP 503) on drift
```

- **No paid services required**: Cloudflare Workers Free tier supports minute-level cron triggers (up to 5 cron triggers per account).
- **No service-role key in the worker**: The Cloudflare Worker only holds `DEPOSIT_WATCHER_SECRET` and calls the Next.js server endpoint. `SUPABASE_SERVICE_ROLE_KEY` remains strictly server-only inside Next.js.
- **Fail-closed by default**: `DEPOSIT_WATCHER_ENABLED` defaults to `false`, and missing `DEPOSIT_WATCHER_SECRET` rejects all requests with `401`. Production deposits remain disabled until explicitly enabled.
- **Withdrawals / signing untouched**: This worker only monitors incoming Base Sepolia USDC deposits; automated withdrawal signing remains disabled (fail-closed).

## Preserved Safety Invariants

1. **Base Sepolia Only (`84532`)**: Refuses mainnet (`NEXT_PUBLIC_ENABLE_MAINNET=true`) and verifies RPC `chainId === 84532` + native USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e` (`6` decimals).
2. **12-Confirmation Floor**: `safeBlock = latestBlock - (Math.max(12, DEPOSIT_WATCHER_MIN_CONFIRMATIONS) - 1)`. Unconfirmed transfers are never scanned or credited.
3. **Idempotency**: `credit_verified_usdc_deposit` deduplicates by `(chain_id, tx_hash, log_index)` in PostgreSQL, so overlapping ticks or cursor replays cannot double-credit.
4. **Preflight & Post-Run Solvency**: If `reconcile_usdc_treasury` reports `is_solvent !== true` before scanning, the watcher halts immediately (`status: "insolvent_preflight"`, HTTP `503`) without scanning, crediting, or advancing the cursor. Post-run drift returns `status: "insolvent_postrun"`, HTTP `503`.
5. **Safe Cursor Advancement & Catch-Up**: `usdc_chain_cursors` advances only after a window's `getLogs`, `getTransactionReceipt`, and `credit_verified_usdc_deposit` calls succeed. If an RPC call fails mid-run, the cursor remains at the last completed window and the next tick resumes automatically from `last_processed_block + 1`. Each run processes at most `DEPOSIT_WATCHER_MAX_WINDOWS_PER_RUN` windows (`default: 10`) of `DEPOSIT_WATCHER_MAX_BLOCK_RANGE` blocks (`default: 200` for public RPC compatibility).

## Required Environment Variables

### Next.js Server Environment (Vercel / Staging Server — Server-Only)

| Variable | Required | Default | Notes |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | — | Target Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes | — | **Server-only.** Never expose to browser or Cloudflare Worker |
| `DEPOSIT_WATCHER_SECRET` | Yes | — | High-entropy shared secret (32+ random bytes) matching the Cloudflare Worker |
| `DEPOSIT_WATCHER_ENABLED` | Yes (to activate) | `false` | Must be explicitly set to `true` to enable scanning |
| `BASE_SEPOLIA_RPC_URL` | Recommended | `https://sepolia.base.org` | Free Alchemy/Infura/QuickNode/PublicNode Base Sepolia RPC recommended to avoid public rate limits |
| `DEPOSIT_WATCHER_MIN_CONFIRMATIONS` | No | `12` | Enforced floor of `12`; lower values are clamped to `12` |
| `DEPOSIT_WATCHER_MAX_BLOCK_RANGE` | No | `200` | Max blocks per `eth_getLogs` call (clamped to `1..2000`; keep `<= 200` on `sepolia.base.org`) |
| `DEPOSIT_WATCHER_MAX_WINDOWS_PER_RUN` | No | `10` | Max windows per invocation (`1..100`) to avoid serverless timeouts |
| `ESCROW_DEPLOYMENT_BLOCK` | No | — | Optional bootstrap start block when `usdc_chain_cursors` is empty |
| `NEXT_PUBLIC_ENABLE_MAINNET` | Yes | `false` | Must remain `false` |

### Cloudflare Worker Environment (`workers/deposit-watcher`)

| Variable | Storage | Notes |
| --- | --- | --- |
| `APP_BASE_URL` | `wrangler.toml` `[vars]` | Base URL of the staging (or approved) Next.js deployment |
| `DEPOSIT_WATCHER_SECRET` | `wrangler secret put DEPOSIT_WATCHER_SECRET` | Must match Next.js server `DEPOSIT_WATCHER_SECRET` |

## Monitoring & Log Signals

The Next.js endpoint and worker emit structured log tags for log-based alerting:

- `[DepositWatcher][START]` — Scan parameters, `latestBlock`, `safeBlock`, `windowsPlanned`, `hasMoreWindows`.
- `[DepositWatcher][CREDITED]` — Successful deposit credit (`txHash`, `logIndex`, `blockNumber`, `toAddress`, `amountBaseUnits`, `confirmations`, `journalEntryId`).
- `[DepositWatcher][ALERT][INSOLVENT_PREFLIGHT]` — **Critical.** HTTP `503`. Ledger insolvent before scan; zero deposits credited. Pause withdrawals and investigate immediately.
- `[DepositWatcher][ALERT][INSOLVENT_POSTRUN]` — **Critical.** HTTP `503`. Post-scan solvency invariant failed. Pause withdrawals and investigate immediately.
- `[DepositWatcher][ERROR][RPC_GET_LOGS]` / `[RPC_GET_RECEIPT]` / `[CREDIT_FAILED]` / `[CURSOR_UPDATE_FAILED]` — HTTP `500`. Cursor was not advanced past the failed window; next tick retries automatically.
- `[DepositWatcher][API][UNAUTHORIZED]` — HTTP `401`. Unauthorized request rejected.
- `[DepositWatcher][DONE]` — End-of-cycle summary (`status`, `solvent`, `windowsScanned`, `creditedDeposits`, `cursorAdvancedTo`).

## Manual / Local Triggering

```bash
# Local staging dry-run against Next.js endpoint (requires DEPOSIT_WATCHER_ENABLED=true & DEPOSIT_WATCHER_SECRET)
curl -X POST http://localhost:3001/api/internal/deposit-watcher \
  -H "x-deposit-watcher-secret: $DEPOSIT_WATCHER_SECRET" \
  -H "content-type: application/json" \
  -d '{"dryRun": true}'
```

The standalone CLI (`scripts/base-sepolia-deposit-watcher.mjs`) remains available for local staging inspection and one-off catch-up runs.
