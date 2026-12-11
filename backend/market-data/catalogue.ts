import 'server-only';

import { getMarketDataProvider } from './providers/coingecko';
import { MarketDataCache } from './cache';
import type { MarketAsset, MarketCatalogueQuery, MarketCatalogueResult } from './types';

const catalogueCache = new MarketDataCache<MarketCatalogueResult>({
  freshTtlMs: 60_000,
  maxStaleMs: 15 * 60_000,
  maxEntries: 100,
});

const tierBoardCache = new MarketDataCache<TierBoard>({
  freshTtlMs: 5 * 60_000,
  maxStaleMs: 60 * 60_000,
  maxEntries: 2,
});

export function clearMarketCatalogueCache(): void {
  catalogueCache.clear();
  tierBoardCache.clear();
}
import { assignTiers, TIER_POOL_SIZE, TIER_SALARY_VERSION, type TierNumber } from '@/lib/tiers';
import { isStablecoinAsset } from '@/lib/stablecoins';
import {
  AUTOMATED_SCREENING_DISCLAIMER,
  DEFAULT_SCREENING_CONFIG,
  deduplicateMarketAssets,
  screenCryptoAsset,
  type ScreeningFlagCode,
} from '@/lib/asset-screening';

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
export function toCatalogueAsset(asset: MarketAsset, config = getCatalogueConfig(), board?: TierBoard | null): CatalogueAsset {
  const eligibility = evaluateEligibility(asset, config);
  const entry = eligibility.eligible ? board?.entries.find((e) => e.asset.providerAssetId === asset.providerAssetId) : undefined;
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

// One 250-coin request normally yields 100 eligible coins; keeps CoinGecko rate-limit usage low.
const TIER_BOARD_PAGE_SIZE = 250;
const TIER_BOARD_MAX_PAGES = 2;

async function fetchTierBoard(config: CatalogueConfig): Promise<TierBoard> {
  const provider = getMarketDataProvider();
  const assets: MarketAsset[] = [];
  let fetchedAt = new Date().toISOString();
  // Screening removes stablecoins and flagged assets, so read past rank 100
  // until there are enough eligible coins to fill every tier.
  for (let page = 1; page <= TIER_BOARD_MAX_PAGES; page += 1) {
    const result = await provider.listAssets({ page, perPage: TIER_BOARD_PAGE_SIZE, sort: 'market_cap_desc' });
    if (page === 1) fetchedAt = result.fetchedAt;
    assets.push(...result.assets);
    const board = buildTierBoard(assets, fetchedAt, config);
    if (board.entries.length >= TIER_POOL_SIZE || !result.hasMore) return board;
  }
  return buildTierBoard(assets, fetchedAt, config);
}

/** The current top-100 eligible coins with tiers and salaries. Cached for 5 minutes. */
export async function getTierBoard(): Promise<TierBoard> {
  const config = getCatalogueConfig();
  if (process.env.NODE_ENV === 'test') return fetchTierBoard(config);
  const cached = await tierBoardCache.getOrFetch('tier-board', () => fetchTierBoard(config));
  return { ...cached.value, isStale: cached.isStale };
}

export async function getMarketCatalogue(query: MarketCatalogueQuery): Promise<CatalogueResult> {
  const config = getCatalogueConfig();
  const provider = getMarketDataProvider();
  const safeQuery: MarketCatalogueQuery = {
    ...query,
    perPage: Math.min(config.maxAssetsPerPage, Math.max(1, query.perPage || 25)),
    page: Math.max(1, query.page || 1),
  };
  const cacheKey = JSON.stringify({
    s: safeQuery.search ?? '',
    c: safeQuery.category ?? '',
    p: safeQuery.page,
    pp: safeQuery.perPage,
    o: safeQuery.sort,
  });
  let result: MarketCatalogueResult;
  let isStale = false;
  if (process.env.NODE_ENV === 'test') {
    result = await provider.listAssets(safeQuery);
  } else {
    const cached = await catalogueCache.getOrFetch(cacheKey, () => provider.listAssets(safeQuery));
    result = cached.value;
    isStale = cached.isStale;
  }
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

  let board: TierBoard | null = null;
  try {
    board = await getTierBoard();
  } catch (err) {
    // Salaries unavailable; assets are still listed without a tier.
    console.warn('[catalogue] tier board unavailable:', err instanceof Error ? err.message : err);
    board = null;
  }
  const assets = filtered.map((a) => toCatalogueAsset(a, config, board));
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
  const provider = getMarketDataProvider();
  const assets = await provider.getAssetsByIds([providerAssetId]);
  const asset = assets[0];
  if (!asset) return null;
  return toCatalogueAsset(asset, config, await getTierBoard());
}
