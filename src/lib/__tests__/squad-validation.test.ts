import { validateSquad, calculateSquadFP, isSquadComplete, SQUAD_BUDGET_FP, SQUAD_MAX_SIZE } from '../squad-validation';
import type { Coin } from '@/types';

const coins: Coin[] = [
  { id: 'c1', symbol: 'ETH', name: 'Ethereum', category: 'L1', coingeckoId: 'ethereum', fpPrice: 200, isActive: true },
  { id: 'c2', symbol: 'SOL', name: 'Solana', category: 'L1', coingeckoId: 'solana', fpPrice: 150, isActive: true },
  { id: 'c3', symbol: 'ARB', name: 'Arbitrum', category: 'L2', coingeckoId: 'arbitrum', fpPrice: 100, isActive: true },
  { id: 'c4', symbol: 'UNI', name: 'Uniswap', category: 'DeFi', coingeckoId: 'uniswap', fpPrice: 120, isActive: true },
  { id: 'c5', symbol: 'SAND', name: 'Sandbox', category: 'Gaming', coingeckoId: 'the-sandbox', fpPrice: 80, isActive: true },
  { id: 'c6', symbol: 'ONDO', name: 'Ondo', category: 'RWA', coingeckoId: 'ondo-finance', fpPrice: 50, isActive: true },
  { id: 'c7', symbol: 'BAD', name: 'Bad', category: 'L1', coingeckoId: 'bad', fpPrice: 0 as any, isActive: false },
  { id: 'usd1', symbol: 'USDC', name: 'USD Coin', category: 'L1', coingeckoId: 'usd-coin', fpPrice: 10, isActive: true },
  { id: 'usd2', symbol: 'AXLUSDC', name: 'Bridged USDC', category: 'L2', coingeckoId: 'axlusdc', fpPrice: 10, isActive: true },
];

describe('squad-validation (flexible squads)', () => {
  it('accepts a valid variable-size squad within budget', () => {
    const result = validateSquad({ selectedCoinIds: ['c1', 'c3', 'c6'], captainCoinId: 'c1', availableCoins: coins });
    expect(result.isValid).toBe(true);
    expect(result.totalFP).toBe(350);
    expect(result.errors).toHaveLength(0);
  });

  it('rejects empty squad', () => {
    const result = validateSquad({ selectedCoinIds: [], captainCoinId: null, availableCoins: coins });
    expect(result.isValid).toBe(false);
    expect(result.errors.some(e => e.code === 'SQUAD_EMPTY')).toBe(true);
  });

  it('rejects duplicate coins', () => {
    const result = validateSquad({ selectedCoinIds: ['c1', 'c1', 'c2'], captainCoinId: 'c1', availableCoins: coins });
    expect(result.isValid).toBe(false);
    expect(result.errors.some(e => e.code === 'DUPLICATE_COIN')).toBe(true);
  });

  it('rejects budget overrun', () => {
    const expensive: Coin[] = [
      { id: 'e1', symbol: 'A', name: 'A', category: 'L1', coingeckoId: 'a', fpPrice: 400, isActive: true },
      { id: 'e2', symbol: 'B', name: 'B', category: 'L2', coingeckoId: 'b', fpPrice: 350, isActive: true },
    ];
    const result = validateSquad({ selectedCoinIds: ['e1', 'e2'], captainCoinId: 'e1', availableCoins: expensive });
    expect(result.isValid).toBe(false);
    expect(result.errors.some(e => e.code === 'BUDGET_EXCEEDED')).toBe(true);
    expect(result.totalFP).toBe(750);
  });

  it('requires captain to be in selected squad', () => {
    const result = validateSquad({ selectedCoinIds: ['c1', 'c2'], captainCoinId: 'c3', availableCoins: coins });
    expect(result.isValid).toBe(false);
    expect(result.errors.some(e => e.code === 'INVALID_CAPTAIN')).toBe(true);
  });

  it('rejects inactive/missing-price coins', () => {
    const result = validateSquad({ selectedCoinIds: ['c7'], captainCoinId: 'c7', availableCoins: coins });
    expect(result.isValid).toBe(false);
    expect(result.errors.some(e => e.code === 'COIN_NOT_ACTIVE' || e.code === 'MISSING_FP_PRICE')).toBe(true);
  });

  it('enforces max size', () => {
    const many = Array.from({ length: SQUAD_MAX_SIZE + 1 }, (_, i) => `x${i}`);
    const manyCoins: Coin[] = many.map((id) => ({ id, symbol: id.toUpperCase(), name: id, category: 'L1', coingeckoId: id, fpPrice: 1, isActive: true }));
    const result = validateSquad({ selectedCoinIds: many, captainCoinId: 'x0', availableCoins: manyCoins });
    expect(result.isValid).toBe(false);
    expect(result.errors.some(e => e.code === 'SQUAD_TOO_LARGE')).toBe(true);
  });

  it('calculates FP from unique selected coins', () => {
    expect(calculateSquadFP(['c1', 'c2', 'c3'], coins)).toBe(450);
  });

  it('isSquadComplete requires min size + captain in squad', () => {
    expect(isSquadComplete(['c1'], 'c1')).toBe(true);
    expect(isSquadComplete(['c1'], null)).toBe(false);
    expect(isSquadComplete([], null)).toBe(false);
  });

  it('budget constant is 700', () => {
    expect(SQUAD_BUDGET_FP).toBe(700);
  });

  it('rejects stablecoins in squads', () => {
    const result = validateSquad({ selectedCoinIds: ['c1', 'usd1'], captainCoinId: 'c1', availableCoins: coins });
    expect(result.isValid).toBe(false);
    expect(result.errors.some(e => e.code === 'STABLECOIN_EXCLUDED')).toBe(true);
  });

  it('rejects bridged/wrapped stablecoin variants', () => {
    const result = validateSquad({ selectedCoinIds: ['usd2'], captainCoinId: 'usd2', availableCoins: coins });
    expect(result.isValid).toBe(false);
    expect(result.errors.some(e => e.code === 'STABLECOIN_EXCLUDED')).toBe(true);
  });
});
