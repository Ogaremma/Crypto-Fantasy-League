import {
  evaluateEligibility,
  getMarketCatalogue,
  isStablecoin,
  toCatalogueAsset,
} from '@backend/market-data/catalogue';
import type { MarketAsset } from '@backend/market-data/types';

const mockListAssets = jest.fn();
const mockGetAssetsByIds = jest.fn();

jest.mock('@backend/market-data/providers/coingecko', () => ({
  getMarketDataProvider: jest.fn(() => ({
    listAssets: mockListAssets,
    getAssetsByIds: mockGetAssetsByIds,
  })),
}));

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

const asset = (over: Partial<MarketAsset>): MarketAsset => ({ ...base, ...over }) as MarketAsset;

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

  it('classifies stablecoins by provider id, symbol, and name', () => {
    expect(isStablecoin(asset({ providerAssetId: 'tether', symbol: 'USDT', name: 'Tether' }))).toBe(true);
    expect(isStablecoin(asset({ providerAssetId: 'usd-coin', symbol: 'USDC', name: 'USD Coin' }))).toBe(true);
    expect(isStablecoin(asset({ providerAssetId: 'dai', symbol: 'DAI', name: 'Dai' }))).toBe(true);
    expect(isStablecoin(asset({ providerAssetId: 'ethena-usde', symbol: 'USDE', name: 'Ethena USDe' }))).toBe(true);
    expect(isStablecoin(asset({ providerAssetId: 'gho', symbol: 'GHO', name: 'GHO' }))).toBe(true);
    expect(isStablecoin(asset({ providerAssetId: 'binance-usd', symbol: 'BUSD', name: 'Binance USD' }))).toBe(true);
    expect(isStablecoin(asset({ providerAssetId: 'magic-internet-money', symbol: 'MIM', name: 'Magic Internet Money' }))).toBe(true);
    expect(isStablecoin(asset({ providerAssetId: 'some-stablecoin-x', symbol: 'XXX', name: 'Some Stablecoin X' }))).toBe(true);
    expect(isStablecoin(asset({ providerAssetId: 'bitcoin', symbol: 'BTC', name: 'Bitcoin' }))).toBe(false);
    expect(isStablecoin(asset({ providerAssetId: 'ethereum', symbol: 'ETH', name: 'Ethereum' }))).toBe(false);
    expect(isStablecoin(asset({ providerAssetId: 'chainlink', symbol: 'LINK', name: 'Chainlink' }))).toBe(false);
    expect(isStablecoin(asset({ providerAssetId: 'axlusdc', symbol: 'AXLUSDC', name: 'Bridged USDC' }))).toBe(true);
    expect(isStablecoin(asset({ providerAssetId: 'usdc-e', symbol: 'USDC.E', name: 'USDC on Base' }))).toBe(true);
    expect(isStablecoin(asset({ providerAssetId: 'weth', symbol: 'WETH', name: 'Wrapped Ether' }))).toBe(false);
    expect(isStablecoin(asset({ providerAssetId: 'usdcx', symbol: 'USDCX', name: 'USDCx' }))).toBe(true);
    expect(isStablecoin(asset({ providerAssetId: 'wintermute-usdc-select', symbol: 'ARMUSDCS', name: 'Wintermute USDC Select' }))).toBe(true);
    expect(isStablecoin(asset({ providerAssetId: 'galaxy-usdc-quality', symbol: 'ETH:GUSDCQ', name: 'Galaxy USDC Quality (Ethereum)' }))).toBe(true);
    expect(isStablecoin(asset({ providerAssetId: 'curve-fi-frax-usdc', symbol: 'CRVFRAX', name: 'Curve.fi FRAX/USDC' }))).toBe(true);
    expect(isStablecoin(asset({ providerAssetId: 'magic-usdc-generator', symbol: 'MUG', name: 'Magic USDC Generator' }))).toBe(true);
    expect(isStablecoin(asset({ providerAssetId: 'sushi', symbol: 'SUSHI', name: 'SushiSwap' }))).toBe(false);
  });

  it('removes stablecoins from catalogue listings (default exclusion on)', async () => {
    mockListAssets.mockReset();
    mockListAssets.mockResolvedValue({
      assets: [
        asset({}),
        asset({ providerAssetId: 'tether', symbol: 'USDT', name: 'Tether' }),
        asset({ providerAssetId: 'usd-coin', symbol: 'USDC', name: 'USD Coin' }),
        asset({ providerAssetId: 'dai', symbol: 'DAI', name: 'Dai' }),
        asset({ providerAssetId: 'ethereum', symbol: 'ETH', name: 'Ethereum' }),
      ],
      page: 1,
      perPage: 25,
      hasMore: false,
      fetchedAt: base.observedAt,
      provider: 'coingecko',
    });
    const result = await getMarketCatalogue({ page: 1, perPage: 25, sort: 'market_cap_desc' });
    const symbols = result.assets.map((a) => a.symbol.toUpperCase());
    expect(symbols).toEqual(['BTC', 'ETH']);
    expect(result.assets.every((a) => a.eligibility.eligible)).toBe(true);
  });

  it('removes stablecoins from search results', async () => {
    mockListAssets.mockReset();
    mockListAssets.mockResolvedValue({
      assets: [asset({ providerAssetId: 'usd-coin', symbol: 'USDC', name: 'USD Coin' })],
      page: 1,
      perPage: 25,
      hasMore: false,
      fetchedAt: base.observedAt,
      provider: 'coingecko',
    });
    const result = await getMarketCatalogue({ search: 'usdc', page: 1, perPage: 25, sort: 'market_cap_desc' });
    expect(result.assets).toEqual([]);
  });
});
