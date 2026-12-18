import {
  buildTierBoard,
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
    // Without a tier board there is no salary.
    expect(toCatalogueAsset(base).fpPrice).toBeNull();
    const board = buildTierBoard([base], base.observedAt);
    const annotated = toCatalogueAsset(base, undefined, board);
    expect(annotated.tier).toBe(1);
    expect(annotated.gameRank).toBe(1);
    expect(annotated.fpPrice).toBe(125);
  });

  it('ranks tiers among eligible coins only, skipping stablecoins', () => {
    const list = [
      asset({}),
      asset({ providerAssetId: 'ethereum', symbol: 'ETH', name: 'Ethereum', marketCapUsd: 400_000_000_000, marketCapRank: 2 }),
      asset({ providerAssetId: 'tether', symbol: 'USDT', name: 'Tether', marketCapUsd: 150_000_000_000, marketCapRank: 3 }),
      asset({ providerAssetId: 'solana', symbol: 'SOL', name: 'Solana', marketCapUsd: 90_000_000_000, marketCapRank: 4 }),
    ];
    const board = buildTierBoard(list, base.observedAt);
    expect(board.entries.map((e) => [e.asset.symbol, e.gameRank, e.tier])).toEqual([
      ['BTC', 1, 1],
      ['ETH', 2, 1],
      ['SOL', 3, 1],
    ]);
    expect(board.salaryVersion).toBe('tier_rank_v1');
  });

  it('tiers only the top 100 eligible coins', () => {
    const many = Array.from({ length: 120 }, (_, i) =>
      asset({ providerAssetId: `coin-${i}`, symbol: `C${i}`, name: `Coin ${i}`, marketCapUsd: 1_000_000_000_000 - i * 1_000_000_000, marketCapRank: i + 1 })
    );
    const board = buildTierBoard(many, base.observedAt);
    expect(board.entries).toHaveLength(100);
    expect(board.entries[99]).toMatchObject({ gameRank: 100, tier: 5, salary: 75 });
    const outside = toCatalogueAsset(many[110], undefined, board);
    expect(outside.eligibility.eligible).toBe(true);
    expect(outside.tier).toBeNull();
    expect(outside.fpPrice).toBeNull();
  });

  it('excludes tokenized fixed-value loan and reinsurance products', () => {
    const heloc = evaluateEligibility({ ...base, providerAssetId: 'figure-heloc', symbol: 'FIGR_HELOC', name: 'Figure Heloc', currentPriceUsd: 1.002 });
    expect(heloc.eligible).toBe(false);
    expect(heloc.flags).toContain('FIXED_VALUE_RWA');
    expect(evaluateEligibility({ ...base, providerAssetId: 'onyc', symbol: 'ONYC', name: 'OnRe Tokenized Reinsurance' }).eligible).toBe(false);
    expect(evaluateEligibility({ ...base, providerAssetId: 'ondo-finance', symbol: 'ONDO', name: 'Ondo' }).eligible).toBe(true);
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
