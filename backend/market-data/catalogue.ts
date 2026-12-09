import 'server-only';

import { getMarketDataProvider } from './providers/coingecko';
import { MarketDataCache } from './cache';
import type { MarketAsset, MarketCatalogueQuery, MarketCatalogueResult } from './types';

const catalogueCache = new MarketDataCache<MarketCatalogueResult>({
  freshTtlMs: 60_000,
  maxStaleMs: 15 * 60_000,
  maxEntries: 100,
});

export function clearMarketCatalogueCache(): void {
  catalogueCache.clear();
}
import { calculateFpPrice, DEFAULT_FP_PRICING_CONFIG, FP_PRICING_VERSION, type FpPricingConfig } from '@/lib/fp-pricing';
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
    pricing: {
      ...DEFAULT_FP_PRICING_CONFIG,
      minMarketCapUsd: numEnv('FP_PRICING_MIN_MARKET_CAP_USD', DEFAULT_FP_PRICING_CONFIG.minMarketCapUsd),
      maxMarketCapUsd: numEnv('FP_PRICING_MAX_MARKET_CAP_USD', DEFAULT_FP_PRICING_CONFIG.maxMarketCapUsd),
      maxFp: Math.min(700, Math.max(1, Math.floor(numEnv('FP_PRICING_MAX_FP', DEFAULT_FP_PRICING_CONFIG.maxFp)))),
      minFp: Math.max(1, Math.floor(numEnv('FP_PRICING_MIN_FP', DEFAULT_FP_PRICING_CONFIG.minFp))),
    },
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
  fpPrice: number | null;
  fpPricingVersion: typeof FP_PRICING_VERSION;
  eligibility: CatalogueEligibility;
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
  pricing: FpPricingConfig;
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

export function toCatalogueAsset(asset: MarketAsset, config = getCatalogueConfig()): CatalogueAsset {
  const eligibility = evaluateEligibility(asset, config);
  let fpPrice: number | null = null;
  if (eligibility.eligible && asset.marketCapUsd !== null) {
    try {
      fpPrice = calculateFpPrice({ assetId: asset.providerAssetId, marketCapUsd: asset.marketCapUsd }, config.pricing).fpPrice;
    } catch {
      fpPrice = null;
    }
  }
  return { ...asset, fpPrice, fpPricingVersion: FP_PRICING_VERSION, eligibility };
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

  const assets = filtered.map((a) => toCatalogueAsset(a, config));
  return {
    assets,
    page: result.page,
    perPage: result.perPage,
    hasMore: result.hasMore,
    fetchedAt: result.fetchedAt,
    provider: result.provider,
    pricingVersion: FP_PRICING_VERSION,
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
  return toCatalogueAsset(asset, config);
}
