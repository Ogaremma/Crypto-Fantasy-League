# Market Data and Dynamic FP Pricing

## Status
- Implemented in code: provider-agnostic market-data interface, CoinGecko server-side adapter, market catalogue API route, deterministic market-cap FP pricing (`mcap_log_v1`), eligibility filtering, snapshot capture service, Cloudflare Worker scaffold, FP price history/competition lock migration.
- Not deployed. No hosted Supabase migrations applied. No Cloudflare/Vercel deploy.
- Local DB verification not completed in this run because Docker/local Supabase was unavailable.

## Provider (CoinGecko)
- Server-side only. Uses `COINGECKO_DEMO_API_KEY` (or `COINGECKO_API_KEY`) via header (`x-cg-demo-api-key` by default).
- Never expose keys to frontend. Frontend uses `/api/market/catalogue`.
- Handles timeout, retries/backoff for 429/5xx, and rejects invalid numeric values.
- Provider identity and timestamps recorded (`provider`, `observedAt`, `fetchedAt`/`collectedAt`).
- Replaceable via `MARKET_DATA_PROVIDER` and `MarketDataProvider` interface.

### Licensing / production note
- Demo API is for development/evaluation; production/commercial use requires appropriate CoinGecko plan and license review.
- Do not assume redistribution/commercial rights. Confirm CoinGecko terms before production launch.
- CoinPaprika free plan is not used as production source for this public product due personal-use/licensing restrictions.

## Catalogue
- Endpoint: `GET /api/market/catalogue?q=&page=&perPage=&sort=`
- Server-side search + pagination (CoinGecko search + markets hydration).
- Fields: name, symbol, logo, USD price, market cap, 24h %, 24h volume, FP cost, eligibility.
- Stable provider ID (`providerAssetId` / CoinGecko `id`) is canonical; do not identify by ticker alone.
- Stablecoins excluded by default (`CATALOGUE_EXCLUDE_STABLECOINS=true`).
- Eligibility thresholds configurable: min market cap, min 24h volume, valid positive price/market cap, suspicious move guard.
- Coverage is provider-limited; do not claim every cryptocurrency.

## FP pricing (versioned)
- Version: `mcap_log_v1`.
- Formula: logarithmic market-cap interpolation between configurable USD bounds.
  - `ratio = clamp((log10(mcap)-log10(minMcap))/(log10(maxMcap)-log10(minMcap)), 0, 1)`
  - `fp = round(minFp + ratio*(maxFp-minFp))`, then clamped to `[minFp,maxFp]`
- Defaults: minFp=1, maxFp=700, minMcap=10,000,000 USD, maxMcap=2,000,000,000,000 USD.
- Integer FP only. BTC/ETH also capped by maxFp.
- Deterministic: same input + config/version => same result.
- Missing/invalid market cap => no FP price (asset ineligible).

## Pricing history / competition locks
- `coin_fp_price_history` stores computed FP prices and market inputs.
- `competition_coin_prices` stores locked per-competition FP prices.
- `lock_competition_coin_prices(competition_id)` copies active coin FP prices once; existing rows are not overwritten.
- Competitions should lock FP at registration-open boundary; existing competition squads retain locked/snapshotted prices.

## Snapshots
- `backend/market-data/snapshots.ts` captures competition opening/closing snapshots.
- Stores price, market cap/volume/change metadata, provider, observed/collected timestamps, snapshot type, competition id.
- Validates time window (`SNAPSHOT_MAX_SKEW_MINUTES`, configurable). Rejects invalid/stale/missing values.
- Unique index prevents duplicate opening/closing snapshot per competition+coin+type; service also checks existing.
- Never substitutes old/missing closing price.

## Cloudflare Worker
- Scaffold in `workers/market-data/` with cron + protected manual `/run` (secret header).
- No public privileged unauthenticated endpoint.
- Secrets via Wrangler secrets. Idempotent job design required before production scheduling.
- Not deployed.

## Failure handling
- Provider errors return 502 from catalogue API; no fake data.
- Snapshot failures reported per asset; no silent replacement.
- Scoring still fails safely when required opening/closing snapshots missing/invalid.

## Required env vars
See `.env.example`: market provider/key/base URL/header/timeout, catalogue thresholds, FP pricing bounds, snapshot skew.
