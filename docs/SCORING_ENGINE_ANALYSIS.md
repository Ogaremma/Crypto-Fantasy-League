# Scoring Engine Analysis & Formula Recommendation

> **Validation Status Notice:** The quantitative comparisons in this document are derived from **synthetic regime stress-test simulations** (`src/lib/scoring-backtest.ts`), **NOT** live historical OHLCV market data. Historical market datasets are not bundled in this repository. Therefore, no formula below should be treated as historically validated until backtested against multi-year historical crypto market data.

---

## 1. Existing Implementation Review

The current production scoring engine (`src/lib/scoring.ts`, `pct_change_v1`) computes:

$$\text{coinPoints}_i = \text{pctChange}_i \times \text{pointsPerPercent} \times \text{multiplier}_i$$

$$\text{squadScore} = \sum_{i \in \text{starters}} \text{coinPoints}_i$$

- `pointsPerPercent = 1`, `captainMultiplier = 2` (starters only; substitutes now score `0` as reserves).
- Uses immutable `opening` and `closing` `price_snapshots` per competition.
- Deterministic rounding (`roundPoints`, 6 decimal places, half away from zero).

### Identified Weaknesses of `pct_change_v1` (Raw Sum)
1. **Flexible Squad Size Distortion:** Because scores are **summed** across all starters, a 10-coin small-cap squad in a +18% bull week scores ~+200 points, whereas a 3-coin BTC/ETH/SOL squad averaging +16% scores only ~+62 points. Conversely, in a bear/crash week, a 10-coin squad loses ~-230 points while a 1-coin squad loses ~-16 points. Under raw summation, squad size dominates asset selection skill.
2. **Unbounded Outlier / Pump Vulnerability:** A single thinly-traded coin pumping +400% (with 2x captain = +800 points) completely swamps all legitimate diversified portfolios.
3. **No Stability / Whipsaw Signal:** Two coins both finishing +10% score identically even if one trended cleanly while the other suffered extreme manipulation swings.

---

## 2. Signal Evaluation & Correlation Analysis

| Signal | Evaluation | Include in MVP? |
|---|---|---|
| **Price Performance (% change)** | Primary objective measure of asset return over the competition window. | **Yes (winsorized/capped)** |
| **Market-Cap Movement** | Over a 7-day weekly competition, circulating supply changes minimally for most assets, making `ΔMarketCap% ≈ ΔPrice%` (>95% correlated). Adding both **double-counts** price movement and creates artificial noise on scheduled token unlocks. | **No (avoids double-counting)** |
| **Volume Movement** | Highly vulnerable to **wash trading** and self-dealing on low-liquidity venues. Rewarding volume spikes directly incentivizes selecting manipulated tokens. Better used as an **eligibility screening gate**, not a positive score multiplier. | **No (screening gate only)** |
| **Stability / Volatility** | Modest penalty on extreme intra-period realized volatility reduces reward for pump-and-dump whipsaws. Requires multi-point intraday/daily snapshots (not just opening/closing). | **Phase 2 (once intraday snapshots exist)** |
| **Cap-Tier Multipliers** | No evidence that arbitrary large-cap/mid-cap/small-cap multipliers improve fairness; they introduce opaque tuning bias. | **No (do not add without empirical evidence)** |

---

## 3. Candidate Formulas Tested (Synthetic Regimes)

Implemented in `src/lib/scoring-backtest.ts` and tested across 5 synthetic market regimes (`bull`, `bear`, `sideways`, `crash`, `pump_manipulation`) and 5 squad archetypes (`large_cap_3`, `balanced_5`, `small_cap_10`, `single_asset_1`, `pump_chaser`):

1. **`raw_sum_v1`** (current baseline):
   $$\sum_{i \in \text{starters}} w_i \cdot r_i \quad (w_i = 2 \text{ if captain else } 1)$$
2. **`winsorized_mean_v2`** (recommended MVP candidate):
   $$\frac{\sum_{i \in \text{starters}} w_i \cdot \text{clamp}(r_i, -50, +100)}{\sum_{i \in \text{starters}} w_i}$$
3. **`risk_adjusted_mean_v2`** (Phase 2 candidate):
   $$\frac{\sum_{i \in \text{starters}} w_i \cdot \left(\text{clamp}(r_i, -50, +100) - 0.15 \cdot \max(0, \sigma_i - 15)\right)}{\sum_{i \in \text{starters}} w_i}$$
4. **`volume_boosted_sum_v1`** (anti-pattern benchmark):
   $$\sum_{i \in \text{starters}} w_i \cdot (r_i + 0.05 \cdot \Delta\text{Vol}_i)$$

### Key Findings from Synthetic Stress Tests
- **Squad Size Fairness:**
  - Under `raw_sum_v1`, `small_cap_10` scores **~3x higher** than `large_cap_3` in `bull` purely due to having 10 starters instead of 3, and **~12x worse** than `single_asset_1` in `bear`/`crash`.
  - Under `winsorized_mean_v2`, `large_cap_3`, `balanced_5`, `small_cap_10`, and `single_asset_1` all compete on the **same normalized return scale**, so skill in picking outperforming assets and the right captain determines rank regardless of whether a player drafts 3 blue-chips or 10 mid/small-caps.
- **Pump & Wash-Trading Resistance:**
  - Under `raw_sum_v1` and `volume_boosted_sum_v1`, `pump_chaser` (holding a +400% / +900% wash-volume token as captain) achieves an insurmountable lead (+806 to +896 pts vs +20 to +40 pts for normal squads).
  - Under `winsorized_mean_v2`, the outlier return is capped at `+100%` (and wash volume grants `0` bonus). Under `risk_adjusted_mean_v2`, the extreme 180% volatility further discounts the manipulated pump.
- **Captain Selection Impact:**
  - With a `2x` captain weight in a captain-weighted mean:
    - In a 1-starter squad, captain weight is `2/2 = 100%` (no extra leverage beyond owning 1 coin — prevents a 1-coin squad from getting a free 2x boost over a 5-coin squad!).
    - In a 3-starter squad, captain accounts for `2/4 = 50%` of squad weight.
    - In a 5-starter squad, captain accounts for `2/6 = 33.3%` of squad weight.
    - In a 10-starter squad, captain accounts for `2/11 = 18.2%` of squad weight.
  - This creates an authentic strategic tradeoff between concentrated conviction and diversification!

---

## 4. Recommendation

1. **Keep `pct_change_v1` intact** for any already-scored competitions so historical scores remain 100% reproducible.
2. **Adopt `winsorized_mean_v2` (pending your approval)** for upcoming weekly competitions with flexible squad sizes:
   - Uses only opening/closing price snapshots (already captured reliably in `price_snapshots`).
   - Eliminates flexible-squad-size distortion (sum bias).
   - Caps single-asset outliers (`[-50%, +100%]`) without arbitrary market-cap tier multipliers.
   - Avoids double-counting market cap and avoids wash-trading manipulation from volume bonuses.
3. **Before production lock-in:** Run `scoring-backtest.ts` against at least 12–24 months of real historical weekly OHLCV data (covering 2022 bear, 2023 sideways, 2024–2025 bull/alt-season, and real flash-crash weeks) to calibrate the exact winsorization bounds and evaluate `risk_adjusted_mean_v2`.

---

## 5. How `scoring_version` Is Stored Per Competition

- **`public.competitions.scoring_version`** (added in `supabase/migrations/20261208000001_phase2_db_integration.sql`):
  - Type: `TEXT NOT NULL DEFAULT 'pct_change_v1' CHECK (scoring_version IN ('pct_change_v1', 'winsorized_mean_v2'))`.
  - Every existing and active competition defaults to `'pct_change_v1'` and is **never silently migrated** to another formula.
- **`public.competition_scores.scoring_version`** & **`public.competition_score_breakdown.scoring_version`**:
  - Record the exact formula version used when scoring each entry, guaranteeing deterministic reproducibility and auditability.
- **Runtime resolution (`src/lib/scoring.ts` → `resolveScoringFormulaVersion`):**
  - `backend/scoring/service.ts` reads `competitions.scoring_version` and passes it into `scoreSquad(...)`. If null/absent on a pre-migration database, it safely defaults to `'pct_change_v1'`.
  - Under both `'pct_change_v1'` and `'winsorized_mean_v2'`, only starting characters score (`role = 'starter'`), captain weighting (`2x`) is applied consistently, and substitutes (`role = 'substitute'`) score `0`.
