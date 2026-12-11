/**
 * Five-tier team structure.
 *
 * Every team is exactly five coins, one from each tier, within a fixed
 * 500-point salary budget. The same rules apply to every competition length.
 *
 * Tiers are assigned by "game rank": a coin's position by market cap among the
 * coins that pass catalogue screening (stablecoins, wrapped duplicates and
 * flagged assets are removed first). Using raw provider rank would leave gaps
 * in the tiers wherever a stablecoin sits, e.g. USDT at rank 3.
 *
 * Salaries are produced by a pluggable salary model. The default
 * `tier_rank_v1` model is a placeholder that spreads each tier's salary range
 * evenly by position within the tier. The planned hybrid valuation model can
 * replace it by implementing `TierSalaryModel`, without changing the tier or
 * team-selection rules.
 */

export type TierNumber = 1 | 2 | 3 | 4 | 5;

export interface TierDefinition {
  tier: TierNumber;
  /** Inclusive game-rank bounds. */
  minRank: number;
  maxRank: number;
  /** Inclusive salary bounds for coins in this tier. */
  minSalary: number;
  maxSalary: number;
}

export const TEAM_SIZE = 5;
export const TEAM_BUDGET = 500;

export const TIERS: readonly TierDefinition[] = [
  { tier: 1, minRank: 1, maxRank: 10, minSalary: 115, maxSalary: 125 },
  { tier: 2, minRank: 11, maxRank: 20, minSalary: 105, maxSalary: 115 },
  { tier: 3, minRank: 21, maxRank: 40, minSalary: 95, maxSalary: 105 },
  { tier: 4, minRank: 41, maxRank: 70, minSalary: 85, maxSalary: 95 },
  { tier: 5, minRank: 71, maxRank: 100, minSalary: 75, maxSalary: 85 },
] as const;

export const TIER_NUMBERS: readonly TierNumber[] = TIERS.map((t) => t.tier);

/** Number of coins in the tiered pool (top 100 eligible coins). */
export const TIER_POOL_SIZE = TIERS[TIERS.length - 1].maxRank;

export function getTierDefinition(tier: TierNumber): TierDefinition {
  const def = TIERS.find((t) => t.tier === tier);
  if (!def) throw new Error(`Unknown tier ${tier}`);
  return def;
}

export function getTierForRank(gameRank: number): TierNumber | null {
  if (!Number.isInteger(gameRank) || gameRank < 1) return null;
  return TIERS.find((t) => gameRank >= t.minRank && gameRank <= t.maxRank)?.tier ?? null;
}

export function isTierNumber(value: unknown): value is TierNumber {
  return typeof value === 'number' && (TIER_NUMBERS as readonly number[]).includes(value);
}

export function tierLabel(tier: TierNumber): string {
  const def = getTierDefinition(tier);
  return `Tier ${tier} · Ranks ${def.minRank}–${def.maxRank}`;
}

/** Cheapest and most expensive possible valid teams under the tier salary ranges. */
export function teamCostBounds(tiers: readonly TierDefinition[] = TIERS): { min: number; max: number } {
  return tiers.reduce(
    (acc, t) => ({ min: acc.min + t.minSalary, max: acc.max + t.maxSalary }),
    { min: 0, max: 0 }
  );
}

// ---------------------------------------------------------------------------
// Salary models
// ---------------------------------------------------------------------------

export interface TierSalaryContext<T = unknown> {
  tier: TierDefinition;
  /** 0-based position inside the tier (0 = highest-ranked coin in the tier). */
  positionInTier: number;
  /** Number of coins actually present in this tier. */
  coinsInTier: number;
  gameRank: number;
  asset: T;
}

export interface TierSalaryModel<T = unknown> {
  readonly version: string;
  salaryFor(_ctx: TierSalaryContext<T>): number;
}

/**
 * Placeholder model: the highest-ranked coin in a tier gets the tier's maximum
 * salary, the lowest-ranked gets the minimum, and the coins in between are
 * spaced evenly (rounded to whole points).
 */
export const rankPositionSalaryModel: TierSalaryModel = {
  version: 'tier_rank_v1',
  salaryFor({ tier, positionInTier, coinsInTier }) {
    if (coinsInTier <= 1) return tier.maxSalary;
    const span = tier.maxSalary - tier.minSalary;
    const raw = tier.maxSalary - (positionInTier / (coinsInTier - 1)) * span;
    return Math.min(tier.maxSalary, Math.max(tier.minSalary, Math.round(raw)));
  },
};

export const DEFAULT_SALARY_MODEL = rankPositionSalaryModel;
export const TIER_SALARY_VERSION = DEFAULT_SALARY_MODEL.version;

export interface TieredAsset<T> {
  asset: T;
  gameRank: number;
  tier: TierNumber;
  salary: number;
}

/**
 * Assigns game rank, tier and salary to coins that are already screened and
 * sorted by market cap (largest first). Only the first TIER_POOL_SIZE coins
 * are tiered; the rest are not selectable.
 */
export function assignTiers<T>(
  eligibleSortedByMarketCap: readonly T[],
  model: TierSalaryModel<T> = DEFAULT_SALARY_MODEL as TierSalaryModel<T>
): TieredAsset<T>[] {
  const pool = eligibleSortedByMarketCap.slice(0, TIER_POOL_SIZE);
  const result: TieredAsset<T>[] = [];
  for (const def of TIERS) {
    const members = pool.slice(def.minRank - 1, def.maxRank);
    members.forEach((asset, positionInTier) => {
      const gameRank = def.minRank + positionInTier;
      const salary = model.salaryFor({ tier: def, positionInTier, coinsInTier: members.length, gameRank, asset });
      if (!Number.isInteger(salary) || salary < def.minSalary || salary > def.maxSalary) {
        throw new Error(`Salary model ${model.version} produced ${salary} for rank ${gameRank}, outside tier ${def.tier} range ${def.minSalary}–${def.maxSalary}`);
      }
      result.push({ asset, gameRank, tier: def.tier, salary });
    });
  }
  return result;
}
