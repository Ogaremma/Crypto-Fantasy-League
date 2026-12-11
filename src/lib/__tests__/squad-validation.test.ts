import { validateSquad, calculateSquadFP, isSquadComplete, SQUAD_BUDGET_FP, SQUAD_MAX_SIZE, SQUAD_MIN_SIZE } from '../squad-validation';
import type { Coin } from '@/types';
import type { TierNumber } from '../tiers';

const coin = (id: string, symbol: string, tier: TierNumber | null, fpPrice: number, extra: Partial<Coin> = {}): Coin => ({
  id,
  symbol,
  name: symbol,
  category: 'L1',
  coingeckoId: id,
  fpPrice,
  isActive: true,
  tier,
  ...extra,
});

// Two coins per tier: the first is the most expensive in its tier.
const coins: Coin[] = [
  coin('t1a', 'BTC', 1, 125), coin('t1b', 'SOL', 1, 116),
  coin('t2a', 'LINK', 2, 115), coin('t2b', 'AVAX', 2, 106),
  coin('t3a', 'UNI', 3, 105), coin('t3b', 'AAVE', 3, 96),
  coin('t4a', 'ARB', 4, 95), coin('t4b', 'OP', 4, 86),
  coin('t5a', 'SAND', 5, 85), coin('t5b', 'AXS', 5, 76),
  coin('untiered', 'TINY', null, 80),
  coin('inactive', 'OLD', 3, 100, { isActive: false }),
  coin('usdc', 'USDC', 1, 120, { coingeckoId: 'usd-coin', name: 'USD Coin' }),
  coin('axlusdc', 'AXLUSDC', 2, 110, { coingeckoId: 'axlusdc', name: 'Bridged USDC' }),
];

const validTeam = ['t1a', 't2b', 't3b', 't4a', 't5b']; // 125 + 106 + 96 + 95 + 76 = 498

describe('squad-validation (five-tier teams)', () => {
  it('uses a fixed 500-point budget and exactly five coins', () => {
    expect(SQUAD_BUDGET_FP).toBe(500);
    expect(SQUAD_MIN_SIZE).toBe(5);
    expect(SQUAD_MAX_SIZE).toBe(5);
  });

  it('accepts one coin from each tier within budget', () => {
    const result = validateSquad({ selectedCoinIds: validTeam, captainCoinId: 't1a', availableCoins: coins });
    expect(result.errors).toEqual([]);
    expect(result.isValid).toBe(true);
    expect(result.totalFP).toBe(498);
    expect(result.filledTiers).toEqual([1, 2, 3, 4, 5]);
    expect(result.missingTiers).toEqual([]);
  });

  it('rejects an empty team', () => {
    const result = validateSquad({ selectedCoinIds: [], captainCoinId: null, availableCoins: coins });
    expect(result.isValid).toBe(false);
    expect(result.errors.some((e) => e.code === 'SQUAD_EMPTY')).toBe(true);
  });

  it('rejects fewer than five coins and names the missing tiers', () => {
    const result = validateSquad({ selectedCoinIds: ['t1a', 't3a', 't5a'], captainCoinId: 't1a', availableCoins: coins });
    expect(result.isValid).toBe(false);
    expect(result.errors.some((e) => e.code === 'INVALID_SQUAD_SIZE')).toBe(true);
    expect(result.missingTiers).toEqual([2, 4]);
    expect(result.errors.find((e) => e.code === 'MISSING_TIER')?.message).toContain('2, 4');
  });

  it('rejects two coins from the same tier, even with five coins', () => {
    // Two Tier 1 coins and no Tier 5 coin.
    const result = validateSquad({ selectedCoinIds: ['t1a', 't1b', 't2b', 't3b', 't4b'], captainCoinId: 't1a', availableCoins: coins });
    expect(result.isValid).toBe(false);
    expect(result.errors.some((e) => e.code === 'DUPLICATE_TIER' && e.tier === 1)).toBe(true);
    expect(result.missingTiers).toEqual([5]);
  });

  it('rejects more than five coins', () => {
    const result = validateSquad({ selectedCoinIds: [...validTeam, 't1b'], captainCoinId: 't1a', availableCoins: coins });
    expect(result.isValid).toBe(false);
    expect(result.errors.some((e) => e.code === 'SQUAD_TOO_LARGE')).toBe(true);
  });

  it('rejects the top coin in every tier because it exceeds 500', () => {
    const result = validateSquad({ selectedCoinIds: ['t1a', 't2a', 't3a', 't4a', 't5a'], captainCoinId: 't1a', availableCoins: coins });
    expect(result.totalFP).toBe(525);
    expect(result.isValid).toBe(false);
    expect(result.errors.some((e) => e.code === 'BUDGET_EXCEEDED')).toBe(true);
  });

  it('rejects duplicate coins', () => {
    const result = validateSquad({ selectedCoinIds: ['t1a', 't1a', 't3a', 't4a', 't5a'], captainCoinId: 't1a', availableCoins: coins });
    expect(result.isValid).toBe(false);
    expect(result.errors.some((e) => e.code === 'DUPLICATE_COIN')).toBe(true);
  });

  it('requires a captain from the selected coins', () => {
    const none = validateSquad({ selectedCoinIds: validTeam, captainCoinId: null, availableCoins: coins });
    expect(none.errors.some((e) => e.code === 'INVALID_CAPTAIN')).toBe(true);
    const outside = validateSquad({ selectedCoinIds: validTeam, captainCoinId: 't1b', availableCoins: coins });
    expect(outside.errors.some((e) => e.code === 'INVALID_CAPTAIN')).toBe(true);
  });

  it('rejects coins outside the top 100 (no tier)', () => {
    const result = validateSquad({ selectedCoinIds: ['t1a', 't2b', 't3b', 't4a', 'untiered'], captainCoinId: 't1a', availableCoins: coins });
    expect(result.isValid).toBe(false);
    expect(result.errors.some((e) => e.code === 'COIN_NOT_TIERED')).toBe(true);
    expect(result.missingTiers).toEqual([5]);
  });

  it('rejects inactive coins', () => {
    const result = validateSquad({ selectedCoinIds: ['t1a', 't2b', 'inactive', 't4a', 't5b'], captainCoinId: 't1a', availableCoins: coins });
    expect(result.errors.some((e) => e.code === 'COIN_NOT_ACTIVE')).toBe(true);
  });

  it('rejects stablecoins, including bridged variants', () => {
    const a = validateSquad({ selectedCoinIds: ['usdc', 't2b', 't3b', 't4a', 't5b'], captainCoinId: 't2b', availableCoins: coins });
    expect(a.errors.some((e) => e.code === 'STABLECOIN_EXCLUDED')).toBe(true);
    const b = validateSquad({ selectedCoinIds: ['t1a', 'axlusdc', 't3b', 't4a', 't5b'], captainCoinId: 't1a', availableCoins: coins });
    expect(b.errors.some((e) => e.code === 'STABLECOIN_EXCLUDED')).toBe(true);
  });

  it('calculates salary from unique selected coins', () => {
    expect(calculateSquadFP(validTeam, coins)).toBe(498);
    expect(calculateSquadFP(['t1a', 't1a'], coins)).toBe(125);
  });

  it('isSquadComplete requires five distinct coins and a captain among them', () => {
    expect(isSquadComplete(validTeam, 't1a')).toBe(true);
    expect(isSquadComplete(validTeam, null)).toBe(false);
    expect(isSquadComplete(validTeam.slice(0, 4), 't1a')).toBe(false);
    expect(isSquadComplete(validTeam, 't1b')).toBe(false);
  });
});
