/** @jest-environment node */

import fs from 'node:fs';
import path from 'node:path';
import { MarketDataCache } from '@backend/market-data/cache';
import {
  clearMarketCatalogueCache,
  getCoreCharactersMarketData,
  getLivePricesByProviderIds,
  getMarketCatalogue,
  getTierBoard,
  getTrendingEligibleAssets,
} from '@backend/market-data/catalogue';
import {
  isMissingTierSchemaError,
  resetTierSyncMemo,
  syncTierBoardToCoins,
} from '@backend/market-data/tier-sync';
import { isFiveTierDraftReady } from '@backend/squad/data';
import { scoreSquad } from '@/lib/scoring';
import type { MarketAsset } from '@backend/market-data/types';
import type { Coin } from '@/types';

const mockListAssets = jest.fn();
const mockGetAssetsByIds = jest.fn();

jest.mock('@backend/market-data/providers/coingecko', () => {
  class CoinGeckoRateLimitError extends Error {
    readonly retryAfterMs: number;
    constructor(message: string, retryAfterMs: number) {
      super(message);
      this.name = 'CoinGeckoRateLimitError';
      this.retryAfterMs = retryAfterMs;
    }
  }
  return {
    CoinGeckoRateLimitError,
    getMarketDataProvider: jest.fn(() => ({
      id: 'coingecko',
      listAssets: mockListAssets,
      getAssetsByIds: mockGetAssetsByIds,
    })),
  };
});

const mockServiceClient = { from: jest.fn() };
jest.mock('@backend/supabase/server', () => ({
  getSupabaseServiceClient: jest.fn(() => mockServiceClient),
  getSupabaseServerClient: jest.fn(),
}));

function makeMarketUniverse(count = 110): MarketAsset[] {
  const now = new Date().toISOString();
  const baseCoins: Array<{ id: string; symbol: string; name: string }> = [
    { id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin' },
    { id: 'ethereum', symbol: 'ETH', name: 'Ethereum' },
    { id: 'tether', symbol: 'USDT', name: 'Tether' }, // stablecoin -> excluded
    { id: 'usd-coin', symbol: 'USDC', name: 'USD Coin' }, // settlement stablecoin -> excluded
    { id: 'solana', symbol: 'SOL', name: 'Solana' },
    { id: 'arbitrum', symbol: 'ARB', name: 'Arbitrum' },
    { id: 'optimism', symbol: 'OP', name: 'Optimism' },
    { id: 'uniswap', symbol: 'UNI', name: 'Uniswap' },
    { id: 'aave', symbol: 'AAVE', name: 'Aave' },
    { id: 'the-sandbox', symbol: 'SAND', name: 'The Sandbox' },
    { id: 'axie-infinity', symbol: 'AXS', name: 'Axie Infinity' },
    { id: 'ondo-finance', symbol: 'ONDO', name: 'Ondo Finance' },
  ];

  const assets: MarketAsset[] = [];
  for (let i = 0; i < count; i++) {
    const preset = baseCoins[i];
    assets.push({
      provider: 'coingecko',
      providerAssetId: preset?.id ?? `coin-${i + 1}`,
      symbol: preset?.symbol ?? `C${i + 1}`,
      name: preset?.name ?? `Coin ${i + 1}`,
      imageUrl: null,
      currentPriceUsd: Math.max(1, 50_000 - i * 100),
      marketCapUsd: 1_500_000_000_000 - i * 5_000_000_000,
      volume24hUsd: 2_000_000_000,
      change24hPct: ((i % 15) - 5) * 1.25,
      marketCapRank: i + 1,
      observedAt: now,
    });
  }
  return assets;
}

describe('PR #14 Recovery, CoinGecko Caching & Deduplication, Tier Sync & Harmonization', () => {
  const savedEnv = { ...process.env };

  beforeEach(() => {
    clearMarketCatalogueCache();
    resetTierSyncMemo();
    mockListAssets.mockReset();
    mockGetAssetsByIds.mockReset();
    mockServiceClient.from.mockReset();
    process.env.MARKET_CACHE_ENABLED_IN_TEST = 'true';
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
  });

  afterEach(() => {
    for (const k of Object.keys(process.env)) {
      if (!(k in savedEnv)) delete process.env[k];
    }
    Object.assign(process.env, savedEnv);
  });

  it('1. MarketDataCache deduplicates concurrent in-flight requests and falls back to stale cache on upstream error', async () => {
    const cache = new MarketDataCache<number>({ freshTtlMs: 50, maxStaleMs: 5_000 });
    let fetchCount = 0;
    const slowFetcher = () =>
      new Promise<number>((resolve) => {
        fetchCount += 1;
        setTimeout(() => resolve(42), 20);
      });

    // Five concurrent callers share ONE upstream fetch.
    const results = await Promise.all([
      cache.getOrFetch('k', slowFetcher),
      cache.getOrFetch('k', slowFetcher),
      cache.getOrFetch('k', slowFetcher),
      cache.getOrFetch('k', slowFetcher),
      cache.getOrFetch('k', slowFetcher),
    ]);
    expect(fetchCount).toBe(1);
    expect(results.every((r) => r.value === 42 && !r.isStale)).toBe(true);

    // After fresh TTL expires, upstream error serves stale data flagged isStale: true.
    const staleRes = await cache.getOrFetch(
      'k',
      async () => {
        throw new Error('CoinGecko 429');
      },
      Date.now() + 200
    );
    expect(staleRes.value).toBe(42);
    expect(staleRes.isStale).toBe(true);
    expect(staleRes.fromCache).toBe(true);
  });

  it('2. Landing & dashboard market loaders share ONE CoinGecko fetch across getTierBoard, getMarketCatalogue, getCoreCharacters, getTrending, and getLivePrices', async () => {
    const universe = makeMarketUniverse(115);
    mockListAssets.mockImplementation(
      () =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                assets: universe,
                page: 1,
                perPage: 250,
                hasMore: false,
                fetchedAt: new Date().toISOString(),
                provider: 'coingecko',
              }),
            15
          )
        )
    );

    const [board, cat, core, trending, livePrices] = await Promise.all([
      getTierBoard(),
      getMarketCatalogue({ page: 1, perPage: 25, sort: 'change_desc' }),
      getCoreCharactersMarketData(),
      getTrendingEligibleAssets(6),
      getLivePricesByProviderIds(['bitcoin', 'ethereum', 'solana']),
    ]);

    // ALL FIVE concurrent consumers triggered exactly ONE CoinGecko HTTP request!
    expect(mockListAssets).toHaveBeenCalledTimes(1);
    expect(mockGetAssetsByIds).toHaveBeenCalledTimes(0);
    expect(board.entries).toHaveLength(100);
    expect(cat.assets.length).toBeGreaterThan(0);
    expect(cat.assets.every((a) => a.symbol !== 'USDT' && a.symbol !== 'USDC')).toBe(true);
    expect(core.assets.length).toBe(9);
    expect(core.assets.every((a) => a.tier != null && a.fpPrice != null)).toBe(true);
    expect(trending.assets).toHaveLength(6);
    expect(livePrices.byProviderId.get('bitcoin')?.symbol).toBe('BTC');
  });

  it('3. syncTierBoardToCoins fails fast WITHOUT 100 sequential upserts when coins.tier column is missing', async () => {
    const missingColError = { code: '42703', message: 'column coins.tier does not exist' };
    expect(isMissingTierSchemaError(missingColError)).toBe(true);

    let fromCallCount = 0;
    mockServiceClient.from.mockImplementation(() => {
      fromCallCount += 1;
      return {
        select: () => ({
          not: () => ({
            eq: () => ({
              order: () => ({
                limit: () => ({
                  maybeSingle: async () => ({ data: null, error: missingColError }),
                }),
              }),
            }),
          }),
        }),
      };
    });

    const first = await syncTierBoardToCoins();
    expect(first.ok).toBe(false);
    expect(first.schemaMissing).toBe(true);
    expect(first.error).toContain('20261211000000_five_tier_team_structure.sql');
    expect(fromCallCount).toBe(1);
    expect(mockListAssets).toHaveBeenCalledTimes(0); // Didn't even waste a CoinGecko call!

    // Second call during cooldown immediately short-circuits with 0 DB calls.
    const second = await syncTierBoardToCoins();
    expect(second.ok).toBe(false);
    expect(second.schemaMissing).toBe(true);
    expect(fromCallCount).toBe(1);
  });

  it('4. syncTierBoardToCoins skips CoinGecko + writes when DB was already synced within 5 minutes', async () => {
    mockServiceClient.from.mockReturnValue({
      select: () => ({
        not: () => ({
          eq: () => ({
            order: () => ({
              limit: () => ({
                maybeSingle: async () => ({
                  data: { tier_assigned_at: new Date().toISOString() },
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }),
    });

    const res = await syncTierBoardToCoins();
    expect(res.ok).toBe(true);
    expect(res.skipped).toBe(true);
    expect(res.upserted).toBe(0);
    expect(mockListAssets).toHaveBeenCalledTimes(0);
  });

  it('5. isFiveTierDraftReady validates exact 5-tier composition and rejects legacy/incomplete drafts', () => {
    const catalogue: Coin[] = ([1, 2, 3, 4, 5] as const).map((tier) => ({
      id: `coin-t${tier}`,
      symbol: `T${tier}`,
      name: `Tier ${tier}`,
      category: 'L1',
      coingeckoId: `tier-${tier}`,
      fpPrice: 100,
      isActive: true,
      tier,
      gameRank: tier * 10 - 5,
    }));

    const validDraft = {
      id: 'sq-1',
      userId: 'u-1',
      name: 'Five Tier',
      captainCoinId: 'coin-t1',
      totalFP: 500,
      updatedAt: new Date().toISOString(),
      coins: catalogue.map((c, idx) => ({
        coinId: c.id,
        category: c.category,
        fpPriceSnapshot: c.fpPrice,
        isCaptain: idx === 0,
        role: 'starter' as const,
        tier: c.tier ?? null,
      })),
    };
    expect(isFiveTierDraftReady(validDraft, catalogue)).toBe(true);

    // Legacy 3-coin draft rejected
    expect(
      isFiveTierDraftReady({ ...validDraft, coins: validDraft.coins.slice(0, 3) }, catalogue)
    ).toBe(false);

    // Draft with a substitute rejected
    expect(
      isFiveTierDraftReady(
        {
          ...validDraft,
          coins: validDraft.coins.map((c, idx) => (idx === 4 ? { ...c, role: 'substitute' as const } : c)),
        },
        catalogue
      )
    ).toBe(false);

    // Draft exceeding 500 budget after ranking/salary change rejected
    const pricier = catalogue.map((c) => ({ ...c, fpPrice: 105 }));
    expect(isFiveTierDraftReady(validDraft, pricier)).toBe(false);
  });

  it('6. Five-tier scoring scores all 5 coins with 2x captain multiplier', () => {
    const coins = [1, 2, 3, 4, 5].map((i) => ({
      coinId: `c${i}`,
      symbol: `T${i}`,
      isCaptain: i === 2,
      role: 'starter' as const,
    }));
    const snapshots = [1, 2, 3, 4, 5].flatMap((i) => [
      { coinId: `c${i}`, priceUsd: 100, capturedAt: '2026-12-01T00:00:00Z', source: 'coingecko', snapshotType: 'opening' as const },
      { coinId: `c${i}`, priceUsd: 100 + i * 2, capturedAt: '2026-12-08T00:00:00Z', source: 'coingecko', snapshotType: 'closing' as const },
    ]);
    // % gains: c1=+2, c2=+4 (captain x2 = +8), c3=+6, c4=+8, c5=+10 -> total = 34
    const scored = scoreSquad({ coins, snapshots });
    expect(scored.breakdown).toHaveLength(5);
    expect(scored.totalPoints).toBe(34);
  });

  it('7. API route /api/internal/market-automation enforces secret auth and rejects unauthorized calls', async () => {
    process.env.MARKET_AUTOMATION_SECRET = 'super-secret-token-12345';
    const { POST } = await import('@/app/api/internal/market-automation/route');

    const noHeader = await POST(new Request('http://localhost/api/internal/market-automation', { method: 'POST' }));
    expect(noHeader.status).toBe(401);

    const wrongHeader = await POST(
      new Request('http://localhost/api/internal/market-automation', {
        method: 'POST',
        headers: { 'x-market-automation-secret': 'wrong-secret' },
      })
    );
    expect(wrongHeader.status).toBe(401);
  });

  it('8. Harmonization migration 20261212000008 preserves five-tier rules, squad persistence, notifications, and strict Base Sepolia security boundaries', () => {
    const sql = fs.readFileSync(
      path.join(process.cwd(), 'supabase/migrations/20261212000008_harmonize_five_tier_and_platform.sql'),
      'utf8'
    );
    expect(sql).toContain('DROP CONSTRAINT IF EXISTS coins_symbol_category_key');
    expect(sql).toContain('public.assert_five_tier_team(v_coin_ids, v_draft.captain_coin_id)');
    expect(sql).toContain('keep_squad_between_competitions');
    expect(sql).toContain('INSERT INTO public.notifications');
    expect(sql).toContain("Paid USDC entry is disabled until payment verification is implemented");
    expect(sql).toContain("v_version := coalesce(v_version, 'tier_rank_v1')");
    expect(sql).not.toContain('31337'); // Never copy local Anvil constraint widening!

    // Client providers no longer load unused wagmi/react-query bundle
    const providersSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/providers.tsx'), 'utf8');
    expect(providersSrc).not.toContain('WagmiProvider');
    expect(providersSrc).not.toContain('QueryClientProvider');
  });
});
