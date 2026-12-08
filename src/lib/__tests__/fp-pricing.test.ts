import { calculateFpPrice, calculateFpPrices, DEFAULT_FP_PRICING_CONFIG, FP_PRICING_VERSION } from '../fp-pricing';

describe('market-cap FP pricing', () => {
  it('is deterministic for same input and version', () => {
    const input = { assetId: 'bitcoin', marketCapUsd: 1_300_000_000_000 };
    const a = calculateFpPrice(input, DEFAULT_FP_PRICING_CONFIG);
    const b = calculateFpPrice(input, DEFAULT_FP_PRICING_CONFIG);
    expect(a).toEqual(b);
    expect(a.version).toBe(FP_PRICING_VERSION);
  });

  it('assigns min FP to very small market caps and max to very large', () => {
    const small = calculateFpPrice({ assetId: 'small', marketCapUsd: 1_000_000 }, DEFAULT_FP_PRICING_CONFIG);
    const huge = calculateFpPrice({ assetId: 'huge', marketCapUsd: 5_000_000_000_000 }, DEFAULT_FP_PRICING_CONFIG);
    expect(small.fpPrice).toBe(DEFAULT_FP_PRICING_CONFIG.minFp);
    expect(huge.fpPrice).toBe(DEFAULT_FP_PRICING_CONFIG.maxFp);
  });

  it('calibrates Bitcoin initial salary around 200-250 FP', () => {
    for (const btcMcap of [800_000_000_000, 1_300_000_000_000, 1_800_000_000_000, 2_500_000_000_000]) {
      const r = calculateFpPrice({ assetId: 'bitcoin', marketCapUsd: btcMcap }, DEFAULT_FP_PRICING_CONFIG);
      expect(r.fpPrice).toBeGreaterThanOrEqual(200);
      expect(r.fpPrice).toBeLessThanOrEqual(250);
    }
  });

  it('gives higher market cap a >= FP cost', () => {
    const low = calculateFpPrice({ assetId: 'a', marketCapUsd: 100_000_000 }, DEFAULT_FP_PRICING_CONFIG);
    const high = calculateFpPrice({ assetId: 'b', marketCapUsd: 100_000_000_000 }, DEFAULT_FP_PRICING_CONFIG);
    expect(high.fpPrice).toBeGreaterThanOrEqual(low.fpPrice);
  });

  it('never exceeds 700 FP and never below 1', () => {
    const vals = [1, 10_000_000, 500_000_000, 10_000_000_000, 1_000_000_000_000, 10_000_000_000_000];
    for (const marketCapUsd of vals) {
      const r = calculateFpPrice({ assetId: String(marketCapUsd), marketCapUsd }, DEFAULT_FP_PRICING_CONFIG);
      expect(r.fpPrice).toBeGreaterThanOrEqual(1);
      expect(r.fpPrice).toBeLessThanOrEqual(700);
      expect(Number.isInteger(r.fpPrice)).toBe(true);
    }
  });

  it('rejects missing/invalid market cap', () => {
    expect(() => calculateFpPrice({ assetId: 'x', marketCapUsd: null })).toThrow(/market cap/i);
    expect(() => calculateFpPrice({ assetId: 'x', marketCapUsd: 0 })).toThrow(/market cap/i);
    expect(() => calculateFpPrice({ assetId: 'x', marketCapUsd: -1 })).toThrow(/market cap/i);
  });

  it('batch pricing is deterministic', () => {
    const inputs = [
      { assetId: 'ethereum', marketCapUsd: 400_000_000_000 },
      { assetId: 'bitcoin', marketCapUsd: 1_300_000_000_000 },
    ];
    expect(calculateFpPrices(inputs)).toEqual(calculateFpPrices(inputs));
  });
});
