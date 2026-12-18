import 'server-only';

import { getMarketDataProvider } from './providers/coingecko';
import { MarketDataCache } from './cache';
import type { MarketAsset, MarketCatalogueQuery, MarketCatalogueResult } from './types';
import { assignTiers, TIER_POOL_SIZE, TIER_SALARY_VERSION, type TierNumber } from '@/lib/tiers';
import { ELIGIBLE_CORE_CHARACTERS, inferCanonicalCategory } from '@/lib/core-characters';
import { isStablecoinAsset } from '@/lib/stablecoins';
import {
  AUTOMATED_SCREENING_DISCLAIMER,
  DEFAULT_SCREENING_CONFIG,
  deduplicateMarketAssets,
  screenCryptoAsset,
  type ScreeningFlagCode,
} from '@/lib/asset-screening';

type MarketUniverseSnapshot = {
  rawAssets: MarketAsset[];
  board: TierBoard;
  entryByProviderId: Map<string, TierBoardEntry>;
  assetByProviderId: Map<string, MarketAsset>;
  fetchedAt: string;
  provider: string;
};

/**
 * Single centralized market universe cache (one 250-coin CoinGecko fetch, cached 5 min,
 * stale fallback up to 60 min, with in-flight promise deduplication).
 * All tier board, landing preview, trending movers, core characters, and standard
 * catalogue queries share this exact snapshot so pages never duplicate CoinGecko calls.
 */
const marketUniverseCache = new MarketDataCache<MarketUniverseSnapshot>({
  freshTtlMs: 5 * 60_000,
  maxStaleMs: 60 * 60_000,
  maxEntries: 2,
});

const catalogueCache = new MarketDataCache<MarketCatalogueResult>({
  freshTtlMs: 2 * 60_000,
  maxStaleMs: 30 * 60_000,
  maxEntries: 100,
});

const assetsByIdsCache = new MarketDataCache<MarketAsset[]>({
  freshTtlMs: 2 * 60_000,
  maxStaleMs: 30 * 60_000,
  maxEntries: 50,
});

export function clearMarketCatalogueCache(): void {
  marketUniverseCache.clear();
  catalogueCache.clear();
  assetsByIdsCache.clear();
}

function numEnv(name: string, fallback: number): number {
  const v = process.env[name];
  if (!v) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function getCatalogueConfig(): CatalogueConfig {
  return {
    excludeStablecoins: (process.env.CATALOGUE_EXCLUDE_STABLECOINS ?? 'true').toLowerCase() !== 'false',
    excludeWrappedAssets: (process.env.CATALOGUE_EXCLUDE_WRAPPED ?? 'true').toLowerCase() !== 'false',
    minMarketCapUsd: numEnv('CATALOGUE_MIN_MARKET_CAP_USD', DEFAULT_SCREENING_CONFIG.minMarketCapUsd),
    minVolume24hUsd: numEnv('CATALOGUE_MIN_VOLUME_24H_USD', DEFAULT_SCREENING_CONFIG.minVolume24hUsd),
    maxVolumeToMarketCapRatio: numEnv('CATALOGUE_MAX_VOL_MCAP_RATIO', DEFAULT_SCREENING_CONFIG.maxVolumeToMarketCapRatio),
    minVolumeToMarketCapRatio: numEnv('CATALOGUE_MIN_VOL_MCAP_RATIO', DEFAULT_SCREENING_CONFIG.minVolumeToMarketCapRatio),
    maxAbsChange24hPct: numEnv('CATALOGUE_MAX_ABS_CHANGE_24H_PCT', DEFAULT_SCREENING_CONFIG.maxAbsChange24hPct),
    maxAssetsPerPage: Math.min(100, Math.max(1, Math.floor(numEnv('CATALOGUE_MAX_PER_PAGE', 50)))),
  };
}

export type CatalogueEligibility = {
  eligible: boolean;
  reason: string | null;
  flags?: ScreeningFlagCode[];
  disclaimer?: string;
};

export type CatalogueAsset = MarketAsset & {
  /** Tier salary. Null when the asset is not in the top 100 eligible coins. */
  fpPrice: number | null;
  fpPricingVersion: string;
  tier: TierNumber | null;
  /** Position by market cap among eligible coins (1–100), or null. */
  gameRank: number | null;
  eligibility: CatalogueEligibility;
};

export type TierBoardEntry = {
  asset: MarketAsset;
  eligibility: CatalogueEligibility;
  gameRank: number;
  tier: TierNumber;
  salary: number;
};

export type TierBoard = {
  entries: TierBoardEntry[];
  fetchedAt: string;
  salaryVersion: string;
  isStale?: boolean;
};

export type CatalogueResult = {
  assets: CatalogueAsset[];
  page: number;
  perPage: number;
  hasMore: boolean;
  fetchedAt: string;
  provider: string;
  pricingVersion: string;
  screeningDisclaimer: string;
  isStale?: boolean;
};

export type CatalogueConfig = {
  excludeStablecoins: boolean;
  excludeWrappedAssets: boolean;
  minMarketCapUsd: number;
  minVolume24hUsd: number;
  maxVolumeToMarketCapRatio: number;
  minVolumeToMarketCapRatio: number;
  maxAbsChange24hPct: number;
  maxAssetsPerPage: number;
};

export function isStablecoin(asset: Pick<MarketAsset, 'providerAssetId' | 'symbol' | 'name'>): boolean {
  return isStablecoinAsset({
    symbol: asset.symbol,
    name: asset.name,
    providerAssetId: asset.providerAssetId,
  });
}

export function evaluateEligibility(asset: MarketAsset, config = getCatalogueConfig()): CatalogueEligibility {
  const screened = screenCryptoAsset(
    {
      providerAssetId: asset.providerAssetId,
      symbol: asset.symbol,
      name: asset.name,
      category: asset.category,
      currentPriceUsd: asset.currentPriceUsd,
      marketCapUsd: asset.marketCapUsd,
      volume24hUsd: asset.volume24hUsd,
      change24hPct: asset.change24hPct,
      marketCapRank: asset.marketCapRank,
      observedAt: asset.observedAt,
    },
    {
      excludeStablecoins: config.excludeStablecoins,
      excludeWrappedAssets: config.excludeWrappedAssets,
      minMarketCapUsd: config.minMarketCapUsd,
      minVolume24hUsd: config.minVolume24hUsd,
      maxVolumeToMarketCapRatio: config.maxVolumeToMarketCapRatio,
      minVolumeToMarketCapRatio: config.minVolumeToMarketCapRatio,
      maxAbsChange24hPct: config.maxAbsChange24hPct,
    }
  );
  return {
    eligible: screened.eligible,
    reason: screened.reason,
    flags: screened.flags,
    disclaimer: screened.disclaimer,
  };
}

/**
 * Annotates an asset with its screening result and, when a tier board is
 * given, its tier, game rank and salary. Assets that are eligible but outside
 * the top 100 eligible coins get no salary and cannot be selected.
 */
export function toCatalogueAsset(
  asset: MarketAsset,
  config = getCatalogueConfig(),
  board?: TierBoard | null,
  entryLookup?: ReadonlyMap<string, TierBoardEntry> | null
): CatalogueAsset {
  const eligibility = evaluateEligibility(asset, config);
  const entry = eligibility.eligible
    ? entryLookup
      ? entryLookup.get(asset.providerAssetId)
      : board?.entries.find((e) => e.asset.providerAssetId === asset.providerAssetId)
    : undefined;
  return {
    ...asset,
    fpPrice: entry?.salary ?? null,
    fpPricingVersion: TIER_SALARY_VERSION,
    tier: entry?.tier ?? null,
    gameRank: entry?.gameRank ?? null,
    eligibility,
  };
}

/** Screens and ranks assets (already sorted by market cap, largest first) into the five tiers. */
export function buildTierBoard(assetsByMarketCap: MarketAsset[], fetchedAt: string, config = getCatalogueConfig()): TierBoard {
  const { unique } = deduplicateMarketAssets(
    assetsByMarketCap.filter((a) => !(config.excludeStablecoins && isStablecoin(a)))
  );
  const eligible = unique
    .map((asset) => ({ asset, eligibility: evaluateEligibility(asset, config) }))
    .filter((x) => x.eligibility.eligible && x.asset.marketCapUsd !== null)
    .sort((a, b) => (b.asset.marketCapUsd ?? 0) - (a.asset.marketCapUsd ?? 0));
  const entries = assignTiers(eligible).map(({ asset, gameRank, tier, salary }) => ({
    asset: asset.asset,
    eligibility: asset.eligibility,
    gameRank,
    tier,
    salary,
  }));
  return { entries, fetchedAt, salaryVersion: TIER_SALARY_VERSION };
}

// One 250-coin request normally yields 100+ eligible coins; keeps CoinGecko rate-limit usage minimal.
const TIER_BOARD_PAGE_SIZE = 250;
const TIER_BOARD_MAX_PAGES = 2;

async function fetchMarketUniverse(config: CatalogueConfig): Promise<MarketUniverseSnapshot> {
  const provider = getMarketDataProvider();
  const rawAssets: MarketAsset[] = [];
  let fetchedAt = new Date().toISOString();
  let providerId = provider.id || 'coingecko';

  for (let page = 1; page <= TIER_BOARD_MAX_PAGES; page += 1) {
    const result = await provider.listAssets({ page, perPage: TIER_BOARD_PAGE_SIZE, sort: 'market_cap_desc' });
    if (page === 1) {
      fetchedAt = result.fetchedAt;
      providerId = result.provider || providerId;
    }
    rawAssets.push(...result.assets);
    const board = buildTierBoard(rawAssets, fetchedAt, config);
    if (board.entries.length >= TIER_POOL_SIZE || !result.hasMore) {
      return {
        rawAssets,
        board,
        entryByProviderId: new Map(board.entries.map((e) => [e.asset.providerAssetId, e])),
        assetByProviderId: new Map(rawAssets.map((a) => [a.providerAssetId, a])),
        fetchedAt,
        provider: providerId,
      };
    }
  }

  const board = buildTierBoard(rawAssets, fetchedAt, config);
  return {
    rawAssets,
    board,
    entryByProviderId: new Map(board.entries.map((e) => [e.asset.providerAssetId, e])),
    assetByProviderId: new Map(rawAssets.map((a) => [a.providerAssetId, a])),
    fetchedAt,
    provider: providerId,
  };
}

function shouldUseCache(): boolean {
  return process.env.NODE_ENV !== 'test' || process.env.MARKET_CACHE_ENABLED_IN_TEST === 'true';
}

async function getMarketUniverse(config = getCatalogueConfig()): Promise<{
  snapshot: MarketUniverseSnapshot;
  isStale: boolean;
}> {
  if (!shouldUseCache()) {
    return { snapshot: await fetchMarketUniverse(config), isStale: false };
  }
  const cached = await marketUniverseCache.getOrFetch('universe:top250', () => fetchMarketUniverse(config));
  return { snapshot: cached.value, isStale: cached.isStale };
}

/** The current top-100 eligible coins with tiers and salaries. Cached for 5 minutes and deduplicated. */
export async function getTierBoard(): Promise<TierBoard> {
  const { snapshot, isStale } = await getMarketUniverse();
  return { ...snapshot.board, isStale };
}

function sortMarketAssets(assets: MarketAsset[], sort: MarketCatalogueQuery['sort']): MarketAsset[] {
  const copy = [...assets];
  switch (sort) {
    case 'market_cap_asc':
      return copy.sort((a, b) => (a.marketCapUsd ?? Infinity) - (b.marketCapUsd ?? Infinity));
    case 'volume_desc':
      return copy.sort((a, b) => (b.volume24hUsd ?? -Infinity) - (a.volume24hUsd ?? -Infinity));
    case 'change_desc':
      return copy.sort((a, b) => (b.change24hPct ?? -Infinity) - (a.change24hPct ?? -Infinity));
    case 'change_asc':
      return copy.sort((a, b) => (a.change24hPct ?? Infinity) - (b.change24hPct ?? Infinity));
    case 'price_desc':
      return copy.sort((a, b) => (b.currentPriceUsd ?? -Infinity) - (a.currentPriceUsd ?? -Infinity));
    case 'price_asc':
      return copy.sort((a, b) => (a.currentPriceUsd ?? Infinity) - (b.currentPriceUsd ?? Infinity));
    case 'market_cap_desc':
    default:
      return copy.sort((a, b) => (b.marketCapUsd ?? -Infinity) - (a.marketCapUsd ?? -Infinity));
  }
}

export async function getMarketCatalogue(query: MarketCatalogueQuery): Promise<CatalogueResult> {
  const config = getCatalogueConfig();
  const safeQuery: MarketCatalogueQuery = {
    ...query,
    perPage: Math.min(config.maxAssetsPerPage, Math.max(1, query.perPage || 25)),
    page: Math.max(1, query.page || 1),
  };

  const canServeFromUniverse =
    !safeQuery.search?.trim() &&
    !safeQuery.category?.trim() &&
    safeQuery.page * safeQuery.perPage <= TIER_BOARD_PAGE_SIZE;

  if (canServeFromUniverse) {
    const { snapshot, isStale } = await getMarketUniverse(config);
    const { unique } = deduplicateMarketAssets(
      snapshot.rawAssets.filter((a) => !(config.excludeStablecoins && isStablecoin(a)))
    );

    const rankFiltered = unique.filter((a) => {
      if (safeQuery.minRank !== undefined && Number.isFinite(safeQuery.minRank)) {
        if (a.marketCapRank === null || a.marketCapRank === undefined || a.marketCapRank < safeQuery.minRank) {
          return false;
        }
      }
      if (safeQuery.maxRank !== undefined && Number.isFinite(safeQuery.maxRank)) {
        if (a.marketCapRank === null || a.marketCapRank === undefined || a.marketCapRank > safeQuery.maxRank) {
          return false;
        }
      }
      return true;
    });

    const isMomentumSort = safeQuery.sort === 'change_desc' || safeQuery.sort === 'change_asc';
    const poolForSort =
      isMomentumSort && safeQuery.page === 1
        ? rankFiltered.filter((a) => snapshot.entryByProviderId.has(a.providerAssetId))
        : rankFiltered;
    const sorted = sortMarketAssets(poolForSort.length > 0 ? poolForSort : rankFiltered, safeQuery.sort);
    const start = (safeQuery.page - 1) * safeQuery.perPage;
    const paged = sorted.slice(start, start + safeQuery.perPage);
    const assets = paged.map((a) =>
      toCatalogueAsset(
        { ...a, category: a.category ?? inferCanonicalCategory(a.symbol, a.providerAssetId) },
        config,
        snapshot.board,
        snapshot.entryByProviderId
      )
    );

    return {
      assets,
      page: safeQuery.page,
      perPage: safeQuery.perPage,
      hasMore: start + safeQuery.perPage < sorted.length,
      fetchedAt: snapshot.fetchedAt,
      provider: snapshot.provider,
      pricingVersion: TIER_SALARY_VERSION,
      screeningDisclaimer: AUTOMATED_SCREENING_DISCLAIMER,
      isStale,
    };
  }

  // Search, category, or deep-page queries: fetch via deduplicated catalogue cache,
  // and enrich from the cached tier board in parallel.
  const provider = getMarketDataProvider();
  const cacheKey = JSON.stringify({
    s: safeQuery.search ?? '',
    c: safeQuery.category ?? '',
    p: safeQuery.page,
    pp: safeQuery.perPage,
    o: safeQuery.sort,
  });

  const [listOutcome, universeOutcome] = await Promise.all([
    !shouldUseCache()
      ? provider.listAssets(safeQuery).then((value) => ({ value, isStale: false }))
      : catalogueCache.getOrFetch(cacheKey, () => provider.listAssets(safeQuery)),
    getMarketUniverse(config).catch((err) => {
      console.warn('[catalogue] tier board unavailable:', err instanceof Error ? err.message : err);
      return null;
    }),
  ]);

  const result = listOutcome.value;
  const isStale = listOutcome.isStale || universeOutcome?.isStale === true;

  const { unique } = deduplicateMarketAssets(
    result.assets.filter((a) => !(config.excludeStablecoins && isStablecoin(a)))
  );

  const filtered = unique.filter((a) => {
    if (safeQuery.minRank !== undefined && Number.isFinite(safeQuery.minRank)) {
      if (a.marketCapRank === null || a.marketCapRank === undefined || a.marketCapRank < safeQuery.minRank) {
        return false;
      }
    }
    if (safeQuery.maxRank !== undefined && Number.isFinite(safeQuery.maxRank)) {
      if (a.marketCapRank === null || a.marketCapRank === undefined || a.marketCapRank > safeQuery.maxRank) {
        return false;
      }
    }
    if (safeQuery.category && safeQuery.category.trim()) {
      const cat = (a.category ?? '').toLowerCase();
      if (!cat || cat !== safeQuery.category.trim().toLowerCase()) {
        return false;
      }
    }
    return true;
  });

  const board = universeOutcome?.snapshot.board ?? null;
  const entryLookup = universeOutcome?.snapshot.entryByProviderId ?? null;
  const assets = filtered.map((a) => toCatalogueAsset(a, config, board, entryLookup));
  return {
    assets,
    page: result.page,
    perPage: result.perPage,
    hasMore: result.hasMore,
    fetchedAt: result.fetchedAt,
    provider: result.provider,
    pricingVersion: TIER_SALARY_VERSION,
    screeningDisclaimer: AUTOMATED_SCREENING_DISCLAIMER,
    isStale,
  };
}

export async function getMarketAssetByProviderId(providerAssetId: string): Promise<CatalogueAsset | null> {
  const config = getCatalogueConfig();
  const { snapshot } = await getMarketUniverse(config);
  const inUniverse = snapshot.assetByProviderId.get(providerAssetId);
  if (inUniverse) {
    return toCatalogueAsset(
      { ...inUniverse, category: inUniverse.category ?? inferCanonicalCategory(inUniverse.symbol, inUniverse.providerAssetId) },
      config,
      snapshot.board,
      snapshot.entryByProviderId
    );
  }
  const provider = getMarketDataProvider();
  const assets = await provider.getAssetsByIds([providerAssetId]);
  const asset = assets[0];
  if (!asset) return null;
  return toCatalogueAsset(
    { ...asset, category: asset.category ?? inferCanonicalCategory(asset.symbol, asset.providerAssetId) },
    config,
    snapshot.board,
    snapshot.entryByProviderId
  );
}

/**
 * Resolves live market data for specific provider IDs (e.g. a user's 5-coin draft team),
 * serving from the shared cached 250-coin universe first so dashboard loads never trigger
 * extra CoinGecko calls for top-250 coins. Never fabricates prices on upstream failure.
 */
export async function getLivePricesByProviderIds(providerIds: string[]): Promise<{
  byProviderId: Map<string, MarketAsset>;
  fetchedAt: string;
  isStale: boolean;
}> {
  const uniqueIds = [...new Set(providerIds.filter(Boolean))];
  if (uniqueIds.length === 0) {
    return { byProviderId: new Map(), fetchedAt: new Date().toISOString(), isStale: false };
  }

  const byProviderId = new Map<string, MarketAsset>();
  let fetchedAt = new Date().toISOString();
  let isStale = false;

  try {
    const universe = await getMarketUniverse();
    fetchedAt = universe.snapshot.fetchedAt;
    isStale = universe.isStale;
    for (const id of uniqueIds) {
      const hit = universe.snapshot.assetByProviderId.get(id);
      if (hit) byProviderId.set(id, hit);
    }
  } catch {
    // Fall through to targeted lookup for requested IDs.
  }

  const missing = uniqueIds.filter((id) => !byProviderId.has(id));
  if (missing.length > 0) {
    const provider = getMarketDataProvider();
    const key = `ids:${[...missing].sort().join(',')}`;
    const fetched = !shouldUseCache()
      ? { value: await provider.getAssetsByIds(missing), isStale: false, cachedAt: new Date().toISOString() }
      : await assetsByIdsCache.getOrFetch(key, () => provider.getAssetsByIds(missing));
    for (const a of fetched.value) {
      byProviderId.set(a.providerAssetId, a);
    }
    if (fetched.isStale) isStale = true;
  }

  return { byProviderId, fetchedAt, isStale };
}

/**
 * Fetches live CoinGecko market prices, 24h changes, tiers, and tier salaries for the
 * eligible core fantasy characters (ETH, SOL, ARB, OP, UNI, AAVE, SAND, AXS, ONDO).
 * Reuses the shared 250-coin universe first to avoid redundant CoinGecko requests.
 * Never fabricates prices when upstream providers fail.
 */
export async function getCoreCharactersMarketData(): Promise<{
  assets: CatalogueAsset[];
  fetchedAt: string;
  isStale: boolean;
}> {
  const config = getCatalogueConfig();
  const ids = ELIGIBLE_CORE_CHARACTERS.map((c) => c.providerAssetId);

  const [{ snapshot, isStale: universeStale }] = await Promise.all([getMarketUniverse(config)]);
  const missingIds = ids.filter((id) => !snapshot.assetByProviderId.has(id));

  let extraMap = new Map<string, MarketAsset>();
  let extraStale = false;
  if (missingIds.length > 0) {
    try {
      const provider = getMarketDataProvider();
      const key = `core_missing:${[...missingIds].sort().join(',')}`;
      const res = !shouldUseCache()
        ? { value: await provider.getAssetsByIds(missingIds), isStale: false }
        : await assetsByIdsCache.getOrFetch(key, () => provider.getAssetsByIds(missingIds));
      extraMap = new Map(res.value.map((a) => [a.providerAssetId, a]));
      extraStale = res.isStale;
    } catch {
      // Keep available universe assets without fabricating missing prices.
    }
  }

  const ordered: CatalogueAsset[] = [];
  for (const def of ELIGIBLE_CORE_CHARACTERS) {
    const market = snapshot.assetByProviderId.get(def.providerAssetId) ?? extraMap.get(def.providerAssetId);
    if (!market) continue;
    ordered.push(
      toCatalogueAsset(
        { ...market, category: def.category },
        config,
        snapshot.board,
        snapshot.entryByProviderId
      )
    );
  }

  return {
    assets: ordered,
    fetchedAt: snapshot.fetchedAt,
    isStale: universeStale || extraStale,
  };
}

/**
 * Top 24h eligible movers from the shared 250-coin tier board snapshot.
 * Used by SSR landing page & dashboard to hydrate MarketPulse with 0 extra HTTP requests.
 */
export async function getTrendingEligibleAssets(limit = 6): Promise<{
  assets: CatalogueAsset[];
  fetchedAt: string;
  isStale: boolean;
}> {
  const config = getCatalogueConfig();
  const { snapshot, isStale } = await getMarketUniverse(config);
  const eligible = snapshot.board.entries
    .filter((e) => e.asset.currentPriceUsd !== null && e.asset.change24hPct !== null)
    .sort((a, b) => (b.asset.change24hPct ?? -Infinity) - (a.asset.change24hPct ?? -Infinity))
    .slice(0, Math.max(1, limit))
    .map((e) =>
      toCatalogueAsset(
        { ...e.asset, category: e.asset.category ?? inferCanonicalCategory(e.asset.symbol, e.asset.providerAssetId) },
        config,
        snapshot.board,
        snapshot.entryByProviderId
      )
    );

  return { assets: eligible, fetchedAt: snapshot.fetchedAt, isStale };
}
