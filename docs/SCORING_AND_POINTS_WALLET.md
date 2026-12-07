# Scoring and Points Wallet (Core Engine)

## Status
- Implemented in code/migrations: flexible squad persistence, deterministic scoring (`pct_change_v1`), scoring tables, points wallet/ledger, leaderboard read model, wallet UI.
- Not implemented: real market-data provider integration, automated snapshot capture jobs, competition entry payment flow, real-money/USDC settlement, production deployment.
- Hosted Supabase not modified by this milestone.

## Squad rules (current)
- Budget: 700 FP max (`SQUAD_BUDGET_FP`).
- Squad size: configurable; default 1..20 (`app_config`: `squad_min_size`, `squad_max_size`).
- No duplicate coins.
- Captain required and must be in squad.
- Captain multiplier: 2x (`captain_multiplier`).
- FP budget is squad-building only. It is not Performance Points and not USDC.

## Scoring lifecycle
1. Competition must have ended (UTC `competition_ends_at` passed) and be in an eligible status (`registration_closed`, `in_progress`, `completed`, or `settled`).
2. Load confirmed entries (`entries.status='confirmed'`) and their squad coin snapshots.
3. Load recorded `price_snapshots` for the competition (`opening` and `closing`) per coin.
4. Validate snapshots: matching competition, matching coin, `is_fresh=true`, `is_valid!=false`, positive finite price, closing timestamp after opening.
5. Score each coin with `pct_change_v1`: `((end-start)/start)*100`, points = rounded(pct_change * points_per_percent), captain gets 2x.
6. Persist `competition_scores` + `competition_score_breakdown` (includes snapshot IDs/timestamps/source/formula version).
7. Apply points ledger entry atomically via `apply_points_ledger_entry` (service-role only, idempotency key `competition_score:{competitionId}:{userId}`).
8. Rank deterministically: score desc, earlier `scored_at` asc; ties share rank (competition ranking).

## Snapshot requirements
- Source of truth: `public.price_snapshots` rows recorded for the competition.
- Required per scored coin: one valid `opening` and one valid `closing` snapshot.
- Missing/invalid/stale/zero-price snapshots fail scoring for that entry; no current-price fallback.
- Historical scores must be reproducible from stored snapshots.

## Points wallet / ledger rules
- Tables: `points_wallets` (balance) and `points_ledger` (append-only).
- Ledger is append-only; updates/deletes blocked by trigger. Corrections use reversal/adjustment entries.
- `apply_points_ledger_entry` is service-role only, locks wallet row, computes `balance_after`, inserts ledger row, updates wallet atomically.
- Idempotency: unique `idempotency_key` prevents duplicate credits on retries/concurrent scoring.
- Negative balances are allowed (losses may exceed prior gains). Policy is explicit to avoid silent clamping.

## Leaderboard
- Reads persisted `competition_scores` and `competition_score_breakdown`.
- Shows rank, player, captain, per-coin contributions, total score, competition status/window, current user rank.
- No fabricated payout/settlement claims; points are not USDC.

## Remaining market-data integration requirements
- Trusted price provider adapter (CoinGecko/Chainlink/etc.) that writes `price_snapshots` with provenance.
- Scheduled/triggered opening+closing snapshot capture at UTC boundaries.
- Freshness/validity monitoring and admin/operator retry path.
- Backfill policy (explicit; no silent substitution).
- Provider outage handling and audit logs.
