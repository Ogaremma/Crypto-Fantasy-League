import { evaluateEligibility, toCatalogueAsset } from '@backend/market-data/catalogue';

const base = {
  provider: 'coingecko' as const,
  providerAssetId: 'bitcoin',
  symbol: 'BTC',
  name: 'Bitcoin',
  imageUrl: null,
  currentPriceUsd: 70000,
  marketCapUsd: 1_300_000_000_000,
  volume24hUsd: 20_000_000_000,
  change24hPct: 1.2,
  marketCapRank: 1,
  observedAt: new Date().toISOString(),
};

describe('catalogue eligibility', () => {
  it('accepts a normal large-cap asset', () => {
    const e = evaluateEligibility(base);
    expect(e.eligible).toBe(true);
    const asset = toCatalogueAsset(base);
    expect(asset.fpPrice).toBeGreaterThanOrEqual(1);
    expect(asset.fpPrice).toBeLessThanOrEqual(700);
  });

  it('excludes stablecoins by default', () => {
    const e = evaluateEligibility({ ...base, providerAssetId: 'tether', symbol: 'USDT', name: 'Tether' });
    expect(e.eligible).toBe(false);
  });

  it('rejects missing market cap/price/volume', () => {
    expect(evaluateEligibility({ ...base, marketCapUsd: null }).eligible).toBe(false);
    expect(evaluateEligibility({ ...base, currentPriceUsd: null }).eligible).toBe(false);
    expect(evaluateEligibility({ ...base, volume24hUsd: null }).eligible).toBe(false);
  });
});
