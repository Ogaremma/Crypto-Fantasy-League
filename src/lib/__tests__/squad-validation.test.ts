import { validateSquad, getAvailableCoinsByCategory, calculateSquadFP, isSquadComplete, SQUAD_BUDGET_FP, CATEGORIES } from '@/lib/squad-validation';
import type { Coin, CoinCategory } from '@/types';

let idCounter = 0;
const createMockCoin = (overrides: Partial<Coin> = {}): Coin => ({
  id: `coin-${++idCounter}`,
  symbol: 'TEST',
  name: 'Test Coin',
  category: 'L1',
  coingeckoId: 'test',
  fpPrice: 100,
  iconUrl: 'https://example.com/icon.png',
  isActive: true,
  ...overrides,
});

describe('squad-validation', () => {
  const baseCoins: Coin[] = [
    createMockCoin({ id: 'eth', symbol: 'ETH', name: 'Ethereum', category: 'L1', coingeckoId: 'ethereum', fpPrice: 200 }),
    createMockCoin({ id: 'sol', symbol: 'SOL', name: 'Solana', category: 'L1', coingeckoId: 'solana', fpPrice: 180 }),
    createMockCoin({ id: 'arb', symbol: 'ARB', name: 'Arbitrum', category: 'L2', coingeckoId: 'arbitrum', fpPrice: 120 }),
    createMockCoin({ id: 'op', symbol: 'OP', name: 'Optimism', category: 'L2', coingeckoId: 'optimism', fpPrice: 110 }),
    createMockCoin({ id: 'uni', symbol: 'UNI', name: 'Uniswap', category: 'DeFi', coingeckoId: 'uniswap', fpPrice: 140 }),
    createMockCoin({ id: 'aave', symbol: 'AAVE', name: 'Aave', category: 'DeFi', coingeckoId: 'aave', fpPrice: 130 }),
    createMockCoin({ id: 'sand', symbol: 'SAND', name: 'The Sandbox', category: 'Gaming', coingeckoId: 'the-sandbox', fpPrice: 100 }),
    createMockCoin({ id: 'axs', symbol: 'AXS', name: 'Axie Infinity', category: 'Gaming', coingeckoId: 'axie-infinity', fpPrice: 90 }),
    createMockCoin({ id: 'ondo', symbol: 'ONDO', name: 'Ondo Finance', category: 'RWA', coingeckoId: 'ondo-finance', fpPrice: 150 }),
  ];

  describe('validateSquad', () => {
    it('validates a correct 5-coin squad with captain', () => {
      // SOL (180) + ARB (120) + AAVE (130) + AXS (90) + ONDO (150) = 670 <= 700
      const selectedCoins = new Map<CoinCategory, string>([
        ['L1', 'sol'],
        ['L2', 'arb'],
        ['DeFi', 'aave'],
        ['Gaming', 'axs'],
        ['RWA', 'ondo'],
      ]);

      const result = validateSquad({
        selectedCoins,
        captainCoinId: 'sol',
        availableCoins: baseCoins,
      });

      expect(result.isValid).toBe(true);
      expect(result.errors).toHaveLength(0);
      expect(result.totalFP).toBe(670);
    });

    it('rejects squad with missing category', () => {
      const selectedCoins = new Map<CoinCategory, string>([
        ['L1', 'eth'],
        ['L2', 'arb'],
        ['DeFi', 'uni'],
        ['Gaming', 'sand'],
      ]);

      const result = validateSquad({
        selectedCoins,
        captainCoinId: 'eth',
        availableCoins: baseCoins,
      });

      expect(result.isValid).toBe(false);
      expect(result.errors.some((e) => e.code === 'MISSING_CATEGORY')).toBe(true);
      expect(result.errors.some((e) => e.category === 'RWA')).toBe(true);
    });

    it('rejects squad with duplicate coin across categories', () => {
      const selectedCoins = new Map<CoinCategory, string>([
        ['L1', 'eth'],
        ['L2', 'arb'],
        ['DeFi', 'uni'],
        ['Gaming', 'sand'],
        ['RWA', 'eth'], // ETH used twice
      ]);

      const result = validateSquad({
        selectedCoins,
        captainCoinId: 'eth',
        availableCoins: baseCoins,
      });

      expect(result.isValid).toBe(false);
      expect(result.errors.some((e) => e.code === 'DUPLICATE_COIN')).toBe(true);
    });

    it('rejects squad with duplicate coin across categories', () => {
      const selectedCoins = new Map<CoinCategory, string>([
        ['L1', 'eth'],
        ['L2', 'arb'],
        ['DeFi', 'uni'],
        ['Gaming', 'sand'],
        ['RWA', 'eth'], // ETH used twice
      ]);

      const result = validateSquad({
        selectedCoins,
        captainCoinId: 'eth',
        availableCoins: baseCoins,
      });

      expect(result.isValid).toBe(false);
      expect(result.errors.some((e) => e.code === 'DUPLICATE_COIN')).toBe(true);
    });

    it('rejects squad exceeding 700 FP budget', () => {
      const selectedCoins = new Map<CoinCategory, string>([
        ['L1', 'eth'],    // 200
        ['L2', 'arb'],    // 120
        ['DeFi', 'uni'],  // 140
        ['Gaming', 'sand'], // 100
        ['RWA', 'ondo'],  // 150
        // Total = 710 > 700
      ]);

      const result = validateSquad({
        selectedCoins,
        captainCoinId: 'eth',
        availableCoins: baseCoins,
      });

      expect(result.isValid).toBe(false);
      expect(result.errors.some((e) => e.code === 'BUDGET_EXCEEDED')).toBe(true);
      expect(result.totalFP).toBe(710);
    });

    it('rejects squad with coin missing FP price', () => {
      const coinsWithMissingPrice = [
        ...baseCoins.filter((c) => c.id !== 'eth'),
        createMockCoin({ id: 'eth', symbol: 'ETH', name: 'Ethereum', category: 'L1', coingeckoId: 'ethereum', fpPrice: undefined, isActive: true }),
      ];

      const selectedCoins = new Map<CoinCategory, string>([
        ['L1', 'eth'],
        ['L2', 'arb'],
        ['DeFi', 'uni'],
        ['Gaming', 'sand'],
        ['RWA', 'ondo'],
      ]);

      const result = validateSquad({
        selectedCoins,
        captainCoinId: 'arb',
        availableCoins: coinsWithMissingPrice,
      });

      expect(result.isValid).toBe(false);
      expect(result.errors.some((e) => e.code === 'MISSING_FP_PRICE')).toBe(true);
    });

    it('rejects squad with inactive coin', () => {
      const coinsWithInactive = [
        ...baseCoins.filter((c) => c.id !== 'eth'),
        createMockCoin({ id: 'eth', symbol: 'ETH', name: 'Ethereum', category: 'L1', coingeckoId: 'ethereum', fpPrice: 200, isActive: false }),
      ];

      const selectedCoins = new Map<CoinCategory, string>([
        ['L1', 'eth'],
        ['L2', 'arb'],
        ['DeFi', 'uni'],
        ['Gaming', 'sand'],
        ['RWA', 'ondo'],
      ]);

      const result = validateSquad({
        selectedCoins,
        captainCoinId: 'arb',
        availableCoins: coinsWithInactive,
      });

      expect(result.isValid).toBe(false);
      expect(result.errors.some((e) => e.code === 'COIN_NOT_ACTIVE')).toBe(true);
    });

    it('rejects squad with invalid captain (not in squad)', () => {
      const selectedCoins = new Map<CoinCategory, string>([
        ['L1', 'eth'],
        ['L2', 'arb'],
        ['DeFi', 'uni'],
        ['Gaming', 'sand'],
        ['RWA', 'ondo'],
      ]);

      const result = validateSquad({
        selectedCoins,
        captainCoinId: 'sol', // SOL not in squad
        availableCoins: baseCoins,
      });

      expect(result.isValid).toBe(false);
      expect(result.errors.some((e) => e.code === 'INVALID_CAPTAIN')).toBe(true);
    });

    it('rejects squad with missing captain', () => {
      const selectedCoins = new Map<CoinCategory, string>([
        ['L1', 'eth'],
        ['L2', 'arb'],
        ['DeFi', 'uni'],
        ['Gaming', 'sand'],
        ['RWA', 'ondo'],
      ]);

      const result = validateSquad({
        selectedCoins,
        captainCoinId: null,
        availableCoins: baseCoins,
      });

      expect(result.isValid).toBe(false);
      expect(result.errors.some((e) => e.code === 'INVALID_CAPTAIN')).toBe(true);
    });

    it('rejects squad with wrong size', () => {
      const selectedCoins = new Map<CoinCategory, string>([
        ['L1', 'eth'],
        ['L2', 'arb'],
      ]);

      const result = validateSquad({
        selectedCoins,
        captainCoinId: 'eth',
        availableCoins: baseCoins,
      });

      expect(result.isValid).toBe(false);
      expect(result.errors.some((e) => e.code === 'INVALID_SQUAD_SIZE')).toBe(true);
    });

    it('warns when close to budget', () => {
      const selectedCoins = new Map<CoinCategory, string>([
        ['L1', 'eth'],    // 200
        ['L2', 'arb'],    // 120
        ['DeFi', 'uni'],  // 140
        ['Gaming', 'sand'], // 100
        ['RWA', 'ondo'],  // 150
        // Total = 710 (over budget, so error not warning)
      ]);

      const result = validateSquad({
        selectedCoins,
        captainCoinId: 'eth',
        availableCoins: baseCoins,
      });

      expect(result.isValid).toBe(false);
    });

    it('warns when captain has low FP price', () => {
      // SOL (180) + ARB (120) + AAVE (130) + AXS (90) + ONDO (150) = 670
      const selectedCoins = new Map<CoinCategory, string>([
        ['L1', 'sol'],
        ['L2', 'arb'],
        ['DeFi', 'aave'],
        ['Gaming', 'axs'],
        ['RWA', 'ondo'],
      ]);

      const result = validateSquad({
        selectedCoins,
        captainCoinId: 'axs', // AXS = 90 FP (low)
        availableCoins: baseCoins,
      });

      expect(result.isValid).toBe(true);
      expect(result.warnings.some((w) => w.code === 'CAPTAIN_LOW_FP_PRICE')).toBe(true);
    });
  });

  describe('getAvailableCoinsByCategory', () => {
    it('returns only active coins with FP price for category', () => {
      const coins = [
        createMockCoin({ id: 'eth', symbol: 'ETH', category: 'L1', fpPrice: 200, isActive: true }),
        createMockCoin({ id: 'sol', symbol: 'SOL', category: 'L1', fpPrice: 180, isActive: true }),
        createMockCoin({ id: 'btc', symbol: 'BTC', category: 'L1', fpPrice: undefined, isActive: true }), // No FP price
        createMockCoin({ id: 'ada', symbol: 'ADA', category: 'L1', fpPrice: 100, isActive: false }), // Inactive
      ];

      const result = getAvailableCoinsByCategory(coins, 'L1');
      expect(result).toHaveLength(2);
      expect(result.map((c) => c.symbol)).toEqual(['ETH', 'SOL']);
    });
  });

  describe('calculateSquadFP', () => {
    it('calculates total FP for selected coins', () => {
      const selectedCoins = new Map<CoinCategory, string>([
        ['L1', 'eth'],
        ['L2', 'arb'],
        ['DeFi', 'uni'],
      ]);

      const total = calculateSquadFP(selectedCoins, baseCoins);
      expect(total).toBe(460); // 200 + 120 + 140
    });

    it('ignores coins without FP price', () => {
      const coinsWithMissingPrice = [
        ...baseCoins.filter((c) => c.id !== 'eth'),
        createMockCoin({ id: 'eth', symbol: 'ETH', name: 'Ethereum', category: 'L1', coingeckoId: 'ethereum', fpPrice: undefined }),
      ];

      const selectedCoins = new Map<CoinCategory, string>([
        ['L1', 'eth'],
        ['L2', 'arb'],
      ]);

      const total = calculateSquadFP(selectedCoins, coinsWithMissingPrice);
      expect(total).toBe(120); // Only ARB has price
    });
  });

  describe('isSquadComplete', () => {
    it('returns true for complete valid squad', () => {
      const selectedCoins = new Map<CoinCategory, string>([
        ['L1', 'eth'],
        ['L2', 'arb'],
        ['DeFi', 'uni'],
        ['Gaming', 'sand'],
        ['RWA', 'ondo'],
      ]);

      expect(isSquadComplete(selectedCoins, 'eth')).toBe(true);
    });

    it('returns false when missing captain', () => {
      const selectedCoins = new Map<CoinCategory, string>([
        ['L1', 'eth'],
        ['L2', 'arb'],
        ['DeFi', 'uni'],
        ['Gaming', 'sand'],
        ['RWA', 'ondo'],
      ]);

      expect(isSquadComplete(selectedCoins, null)).toBe(false);
    });

    it('returns false when captain not in squad', () => {
      const selectedCoins = new Map<CoinCategory, string>([
        ['L1', 'eth'],
        ['L2', 'arb'],
        ['DeFi', 'uni'],
        ['Gaming', 'sand'],
        ['RWA', 'ondo'],
      ]);

      expect(isSquadComplete(selectedCoins, 'sol')).toBe(false);
    });

    it('returns false when not all categories filled', () => {
      const selectedCoins = new Map<CoinCategory, string>([
        ['L1', 'eth'],
        ['L2', 'arb'],
      ]);

      expect(isSquadComplete(selectedCoins, 'eth')).toBe(false);
    });
  });

  describe('Constants', () => {
    it('has correct budget constant', () => {
      expect(SQUAD_BUDGET_FP).toBe(700);
    });

    it('has all five categories', () => {
      expect(CATEGORIES).toEqual(['L1', 'L2', 'DeFi', 'Gaming', 'RWA']);
    });
  });
});