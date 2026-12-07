import 'server-only';

import { getMarketDataProvider } from './providers/coingecko';
import type { MarketAsset, MarketCatalogueQuery } from './types';
import { calculateFpPrice, DEFAULT_FP_PRICING_CONFIG, FP_PRICING_VERSION, type FpPricingConfig } from '@/lib/fp-pricing';

export type CatalogueEligibility = {
  eligible: boolean;
  reason: string | null;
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
};

export type CatalogueConfig = {
  pricing: FpPricingConfig;
  excludeStablecoins: boolean;
  minMarketCapUsd: number;
  minVolume24hUsd: number;
  maxAssetsPerPage: number;
};

const STABLECOIN_IDS = new Set([
  'tether','usd-coin','dai','first-digital-usd','ethena-usde','usds','frax','true-usd',
  'paypal-usd','gusd','usdd','tether-gold','pax-gold','usde','fdusd','pyusd','eurc','usdb',
]);
const STABLECOIN_SYMBOLS = new Set(['USDT','USDC','DAI','FDUSD','USDE','USDS','FRAX','TUSD','PYUSD','GUSD','USDD','EURC','USDB']);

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
      maxFp: Math.min(700, Math.max(1, Math.floor(numEnv('FP_PRICING_MAX_FP', 700)))),
      minFp: Math.max(1, Math.floor(numEnv('FP_PRICING_MIN_FP', 1))),
    },
    excludeStablecoins: (process.env.CATALOGUE_EXCLUDE_STABLECOINS ?? 'true').toLowerCase() !== 'false',
    minMarketCapUsd: numEnv('CATALOGUE_MIN_MARKET_CAP_USD', 10_000_000),
    minVolume24hUsd: numEnv('CATALOGUE_MIN_VOLUME_24H_USD', 100_000),
    maxAssetsPerPage: Math.min(100, Math.max(1, Math.floor(numEnv('CATALOGUE_MAX_PER_PAGE', 50)))),
  };
}

function isStablecoin(asset: MarketAsset): boolean {
  if (STABLECOIN_IDS.has(asset.providerAssetId.toLowerCase())) return true;
  if (STABLECOIN_SYMBOLS.has(asset.symbol.toUpperCase())) return true;
  const name = asset.name.toLowerCase();
  if (name.includes('usd coin') || name === 'tether' || name.includes('stablecoin')) return true;
  return false;
}

export function evaluateEligibility(asset: MarketAsset, config = getCatalogueConfig()): CatalogueEligibility {
  if (config.excludeStablecoins && isStablecoin(asset)) return { eligible: false, reason: 'Stablecoins are excluded from fantasy selection.' };
  if (asset.currentPriceUsd === null || !Number.isFinite(asset.currentPriceUsd) || asset.currentPriceUsd <= 0) {
    return { eligible: false, reason: 'Missing or invalid USD price.' };
  }
  if (asset.marketCapUsd === null || !Number.isFinite(asset.marketCapUsd) || asset.marketCapUsd <= 0) {
    return { eligible: false, reason: 'Missing or invalid market capitalisation.' };
  }
  if (asset.marketCapUsd < config.minMarketCapUsd) {
    return { eligible: false, reason: `Market capitalisation below minimum (${config.minMarketCapUsd} USD).` };
  }
  if (asset.volume24hUsd === null || !Number.isFinite(asset.volume24hUsd) || asset.volume24hUsd < config.minVolume24hUsd) {
    return { eligible: false, reason: `24h volume missing/insufficient (min ${config.minVolume24hUsd} USD).` };
  }
  // Basic suspicious-data guard
  if (asset.change24hPct !== null && Math.abs(asset.change24hPct) > 1000) {
    return { eligible: false, reason: 'Suspicious 24h price change; excluded.' };
  }
  return { eligible: true, reason: null };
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
  const result = await provider.listAssets(safeQuery);
  const assets = result.assets.map((a) => toCatalogueAsset(a, config));
  return {
    assets,
    page: result.page,
    perPage: result.perPage,
    hasMore: result.hasMore,
    fetchedAt: result.fetchedAt,
    provider: result.provider,
    pricingVersion: FP_PRICING_VERSION,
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
