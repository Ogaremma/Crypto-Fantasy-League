import {
  assignTiers,
  getTierForRank,
  rankPositionSalaryModel,
  teamCostBounds,
  TEAM_BUDGET,
  TEAM_SIZE,
  TIER_POOL_SIZE,
  TIERS,
  type TierSalaryModel,
} from '../tiers';

const pool = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `coin-${i + 1}` }));

describe('five-tier structure', () => {
  it('defines five tiers covering ranks 1–100 with no gaps', () => {
    expect(TIERS.map((t) => [t.minRank, t.maxRank])).toEqual([[1, 10], [11, 20], [21, 40], [41, 70], [71, 100]]);
    expect(TIER_POOL_SIZE).toBe(100);
    expect(TEAM_SIZE).toBe(5);
    expect(TEAM_BUDGET).toBe(500);
    for (let i = 1; i < TIERS.length; i += 1) expect(TIERS[i].minRank).toBe(TIERS[i - 1].maxRank + 1);
  });

  it('maps ranks to tiers', () => {
    expect(getTierForRank(1)).toBe(1);
    expect(getTierForRank(10)).toBe(1);
    expect(getTierForRank(11)).toBe(2);
    expect(getTierForRank(40)).toBe(3);
    expect(getTierForRank(41)).toBe(4);
    expect(getTierForRank(100)).toBe(5);
    expect(getTierForRank(101)).toBeNull();
    expect(getTierForRank(0)).toBeNull();
  });

  it('keeps salary ranges compatible with the 500 budget', () => {
    const { min, max } = teamCostBounds();
    expect(min).toBe(475); // cheapest coin in every tier always fits
    expect(max).toBe(525); // best coin in every tier never fits, forcing trade-offs
    expect(min).toBeLessThanOrEqual(TEAM_BUDGET);
    expect(max).toBeGreaterThan(TEAM_BUDGET);
  });
});

describe('assignTiers with the placeholder rank salary model', () => {
  const tiered = assignTiers(pool(130));

  it('tiers only the top 100 coins', () => {
    expect(tiered).toHaveLength(100);
    expect(tiered[0]).toMatchObject({ gameRank: 1, tier: 1 });
    expect(tiered[99]).toMatchObject({ gameRank: 100, tier: 5 });
    expect(tiered.map((t) => t.asset.id)).not.toContain('coin-101');
  });

  it('gives the top coin of each tier its maximum salary and the bottom coin its minimum', () => {
    for (const def of TIERS) {
      const members = tiered.filter((t) => t.tier === def.tier);
      expect(members).toHaveLength(def.maxRank - def.minRank + 1);
      expect(members[0].salary).toBe(def.maxSalary);
      expect(members[members.length - 1].salary).toBe(def.minSalary);
    }
  });

  it('never increases salary as rank gets worse within a tier', () => {
    for (const def of TIERS) {
      const salaries = tiered.filter((t) => t.tier === def.tier).map((t) => t.salary);
      for (let i = 1; i < salaries.length; i += 1) expect(salaries[i]).toBeLessThanOrEqual(salaries[i - 1]);
    }
  });

  it('produces whole-number salaries', () => {
    expect(tiered.every((t) => Number.isInteger(t.salary))).toBe(true);
    expect(tiered.slice(0, 10).map((t) => t.salary)).toEqual([125, 124, 123, 122, 121, 119, 118, 117, 116, 115]);
  });

  it('handles a short pool by tiering what exists', () => {
    const short = assignTiers(pool(15));
    expect(short).toHaveLength(15);
    expect(short.filter((t) => t.tier === 2)).toHaveLength(5);
    expect(short.find((t) => t.gameRank === 15)?.salary).toBe(105); // bottom of a 5-coin Tier 2
  });

  it('is deterministic', () => {
    expect(assignTiers(pool(100))).toEqual(assignTiers(pool(100)));
    expect(rankPositionSalaryModel.version).toBe('tier_rank_v1');
  });
});

describe('replaceable salary model', () => {
  it('accepts a different model without changing tiers', () => {
    const flat: TierSalaryModel = { version: 'flat_test', salaryFor: ({ tier }) => tier.minSalary };
    const tiered = assignTiers(pool(100), flat);
    expect(tiered.map((t) => t.tier)).toEqual(assignTiers(pool(100)).map((t) => t.tier));
    expect(tiered[0].salary).toBe(115);
  });

  it('rejects a model that prices a coin outside its tier range', () => {
    const broken: TierSalaryModel = { version: 'broken', salaryFor: () => 300 };
    expect(() => assignTiers(pool(10), broken)).toThrow(/outside tier 1 range/);
  });
});
