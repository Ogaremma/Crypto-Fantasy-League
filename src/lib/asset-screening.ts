import { isStablecoinAsset } from './stablecoins';

export const AUTOMATED_SCREENING_DISCLAIMER =
  'Automated eligibility checks screen for known risk indicators (stablecoins, wrapped/bridged assets, duplicates, suspicious volume, and unreliable market data) but cannot guarantee that any cryptocurrency is legitimate or free of fraud.';

export type ScreeningFlagCode =
  | 'STABLECOIN'
  | 'WRAPPED_OR_DERIVATIVE'
  | 'FIXED_VALUE_RWA'
  | 'DUPLICATE_ASSET'
  | 'INVALID_PRICE'
  | 'INVALID_MARKET_CAP'
  | 'BELOW_MIN_MARKET_CAP'
  | 'INSUFFICIENT_VOLUME'
  | 'SUSPICIOUS_WASH_VOLUME'
  | 'ILLIQUID_TURNOVER'
  | 'EXTREME_PRICE_SWING'
  | 'STALE_MARKET_DATA'
  | 'SCAM_RISK_INDICATOR';

export interface ScreeningInput {
  providerAssetId: string;
  symbol: string;
  name: string;
  category?: string | null;
  currentPriceUsd: number | null | undefined;
  marketCapUsd: number | null | undefined;
  volume24hUsd: number | null | undefined;
  change24hPct: number | null | undefined;
  marketCapRank?: number | null;
  observedAt?: string | null;
}

export interface ScreeningConfig {
  excludeStablecoins: boolean;
  excludeWrappedAssets: boolean;
  minMarketCapUsd: number;
  minVolume24hUsd: number;
  /** Maximum 24h volume / market cap ratio before flagging potential wash trading */
  maxVolumeToMarketCapRatio: number;
  /** Minimum 24h volume / market cap ratio to avoid illiquid/dead assets */
  minVolumeToMarketCapRatio: number;
  /** Maximum absolute 24h price change (%) before flagging unreliable/manipulated data */
  maxAbsChange24hPct: number;
  /** Maximum age of observedAt in hours before flagging stale data (null disables) */
  maxDataAgeHours: number | null;
}

export const DEFAULT_SCREENING_CONFIG: ScreeningConfig = {
  excludeStablecoins: true,
  excludeWrappedAssets: true,
  minMarketCapUsd: 10_000_000,
  minVolume24hUsd: 100_000,
  maxVolumeToMarketCapRatio: 5.0,
  minVolumeToMarketCapRatio: 0.0005,
  maxAbsChange24hPct: 500,
  maxDataAgeHours: 24,
};

export interface ScreeningResult {
  eligible: boolean;
  reason: string | null;
  flags: ScreeningFlagCode[];
  disclaimer: string;
}

const WRAPPED_ASSET_IDS = new Set([
  'wrapped-bitcoin',
  'weth',
  'wrapped-ether',
  'wrapped-steth',
  'staked-ether',
  'lido-staked-ether',
  'coinbase-wrapped-btc',
  'coinbase-wrapped-staked-eth',
  'rocket-pool-eth',
  'wrapped-bnb',
  'wbnb',
  'wrapped-avax',
  'wrapped-solana',
  'wrapped-matic',
  'wrapped-fantom',
  'renbtc',
  'hbtc',
  'tbtc',
  'solv-btc',
  'wrapped-eeth',
  'ether-fi-staked-eth',
  'renzo-restaked-eth',
  'mantle-staked-ether',
  'binance-staked-sol',
  'marinade-staked-sol',
  'jito-staked-sol',
  'frax-ether',
  'staked-frax-ether',
]);

const WRAPPED_ASSET_SYMBOLS = new Set([
  'WBTC',
  'WETH',
  'WSTETH',
  'STETH',
  'CBBTC',
  'CBETH',
  'RETH',
  'WBNB',
  'WAVAX',
  'WSOL',
  'WMATIC',
  'WFTM',
  'RENBTC',
  'HBTC',
  'TBTC',
  'SOLVBTC',
  'WEETH',
  'EZETH',
  'METH',
  'BNSOL',
  'MSOL',
  'JITOSOL',
  'FRXETH',
  'SFRXETH',
  'BTCB',
  'BTC.B',
]);

const SCAM_NAME_PATTERNS: RegExp[] = [
  /\bairdrop\b/i,
  /\bclaim\s+(now|reward|token|voucher)\b/i,
  /\breward\s+voucher\b/i,
  /\bvisit\s+[a-z0-9.-]+\.(com|io|xyz|org|net)\b/i,
  /\bfree\s+(btc|eth|usdc|usdt|sol)\b/i,
  /\b(fake|test|scam|honeypot)\b/i,
];

/**
 * Tokenized loans, credit and reinsurance products are priced close to a fixed
 * value, so their price barely moves and they would hardly score. They are not
 * stablecoins, so they are listed separately. Add new ones by provider ID.
 */
const FIXED_VALUE_RWA_IDS = new Set([
  'figure-heloc', // Figure HELOC: tokenized home-equity loans (~$1)
  'onyc', // OnRe Tokenized Reinsurance
]);

export function isFixedValueRwaAsset(asset: { providerAssetId?: string }): boolean {
  return FIXED_VALUE_RWA_IDS.has((asset.providerAssetId ?? '').trim().toLowerCase());
}

export function isWrappedOrDerivativeAsset(asset: {
  providerAssetId?: string;
  symbol: string;
  name: string;
}): boolean {
  const id = (asset.providerAssetId ?? '').trim().toLowerCase();
  const symbol = asset.symbol.trim().toUpperCase();
  const name = asset.name.trim().toLowerCase();

  if (WRAPPED_ASSET_IDS.has(id)) return true;
  if (WRAPPED_ASSET_SYMBOLS.has(symbol)) return true;

  if (
    id.startsWith('wrapped-') ||
    id.startsWith('bridged-') ||
    id.includes('-wormhole') ||
    id.includes('portal-bridged') ||
    id.includes('binance-peg-')
  ) {
    return true;
  }

  if (
    name.startsWith('wrapped ') ||
    name.startsWith('bridged ') ||
    name.includes('binance-peg') ||
    name.includes('(wormhole)') ||
    name.includes('liquid staked') ||
    name.includes('staked ether') ||
    name.includes('staked sol')
  ) {
    return true;
  }

  return false;
}

export function hasScamRiskIndicator(asset: ScreeningInput): boolean {
  const name = asset.name.trim();
  const symbol = asset.symbol.trim();

  if (!name || !symbol) return true;
  if (symbol.length > 20) return true;
  if (/https?:\/\/|www\.|\.com\b|\.xyz\b|\.io\b/i.test(name) || /https?:\/\/|www\./i.test(symbol)) {
    return true;
  }
  if (SCAM_NAME_PATTERNS.some((pattern) => pattern.test(name))) {
    return true;
  }

  return false;
}

export function screenCryptoAsset(
  asset: ScreeningInput,
  config: Partial<ScreeningConfig> = {},
  nowMs: number = Date.now()
): ScreeningResult {
  const cfg: ScreeningConfig = { ...DEFAULT_SCREENING_CONFIG, ...config };
  const flags: ScreeningFlagCode[] = [];
  let primaryReason: string | null = null;

  const addFlag = (code: ScreeningFlagCode, reason: string) => {
    flags.push(code);
    if (!primaryReason) primaryReason = reason;
  };

  if (
    cfg.excludeStablecoins &&
    isStablecoinAsset({
      symbol: asset.symbol,
      name: asset.name,
      providerAssetId: asset.providerAssetId,
    })
  ) {
    addFlag('STABLECOIN', 'Stablecoins are excluded from fantasy selection.');
  }

  if (cfg.excludeWrappedAssets && isWrappedOrDerivativeAsset(asset)) {
    addFlag('WRAPPED_OR_DERIVATIVE', 'Wrapped, bridged, or liquid-staked derivative assets are excluded to avoid duplicate exposure.');
  }

  if (isFixedValueRwaAsset(asset)) {
    addFlag('FIXED_VALUE_RWA', 'Tokenized loan and reinsurance products hold a near-fixed price, so they are excluded from fantasy selection.');
  }

  if (hasScamRiskIndicator(asset)) {
    addFlag('SCAM_RISK_INDICATOR', 'Asset triggered automated scam/impersonation risk indicators.');
  }

  if (
    asset.currentPriceUsd === null ||
    asset.currentPriceUsd === undefined ||
    !Number.isFinite(asset.currentPriceUsd) ||
    asset.currentPriceUsd <= 0
  ) {
    addFlag('INVALID_PRICE', 'Missing or invalid USD price.');
  }

  if (
    asset.marketCapUsd === null ||
    asset.marketCapUsd === undefined ||
    !Number.isFinite(asset.marketCapUsd) ||
    asset.marketCapUsd <= 0
  ) {
    addFlag('INVALID_MARKET_CAP', 'Missing or invalid market capitalisation.');
  } else if (asset.marketCapUsd < cfg.minMarketCapUsd) {
    addFlag(
      'BELOW_MIN_MARKET_CAP',
      `Market capitalisation below minimum (${cfg.minMarketCapUsd} USD).`
    );
  }

  if (
    asset.volume24hUsd === null ||
    asset.volume24hUsd === undefined ||
    !Number.isFinite(asset.volume24hUsd) ||
    asset.volume24hUsd < cfg.minVolume24hUsd
  ) {
    addFlag(
      'INSUFFICIENT_VOLUME',
      `24h volume missing or below minimum (${cfg.minVolume24hUsd} USD).`
    );
  } else if (
    asset.marketCapUsd !== null &&
    asset.marketCapUsd !== undefined &&
    Number.isFinite(asset.marketCapUsd) &&
    asset.marketCapUsd > 0
  ) {
    const turnover = asset.volume24hUsd / asset.marketCapUsd;
    if (turnover > cfg.maxVolumeToMarketCapRatio) {
      addFlag(
        'SUSPICIOUS_WASH_VOLUME',
        `Suspicious 24h volume-to-market-cap ratio (${turnover.toFixed(2)}x > ${cfg.maxVolumeToMarketCapRatio}x); possible wash trading.`
      );
    } else if (turnover < cfg.minVolumeToMarketCapRatio) {
      addFlag(
        'ILLIQUID_TURNOVER',
        `Extremely low 24h turnover ratio (${(turnover * 100).toFixed(4)}%); unreliable liquidity.`
      );
    }
  }

  if (
    asset.change24hPct !== null &&
    asset.change24hPct !== undefined &&
    (!Number.isFinite(asset.change24hPct) || Math.abs(asset.change24hPct) > cfg.maxAbsChange24hPct)
  ) {
    addFlag('EXTREME_PRICE_SWING', 'Suspicious 24h price change; excluded as unreliable market data.');
  }

  if (cfg.maxDataAgeHours !== null && asset.observedAt) {
    const observedMs = Date.parse(asset.observedAt);
    if (!Number.isFinite(observedMs)) {
      addFlag('STALE_MARKET_DATA', 'Unparseable market observation timestamp.');
    } else {
      const ageHours = (nowMs - observedMs) / (1000 * 60 * 60);
      if (ageHours > cfg.maxDataAgeHours) {
        addFlag(
          'STALE_MARKET_DATA',
          `Market data is stale (${ageHours.toFixed(1)}h old > ${cfg.maxDataAgeHours}h limit).`
        );
      }
    }
  }

  return {
    eligible: flags.length === 0,
    reason: primaryReason,
    flags,
    disclaimer: AUTOMATED_SCREENING_DISCLAIMER,
  };
}

/**
 * Deduplicates a list of assets by providerAssetId and canonical symbol,
 * keeping the highest market-cap (or lowest rank) entry and marking duplicates.
 */
export function deduplicateMarketAssets<
  T extends Pick<ScreeningInput, 'providerAssetId' | 'symbol' | 'marketCapUsd' | 'marketCapRank'>
>(assets: T[]): { unique: T[]; duplicates: T[] } {
  const sorted = [...assets].sort((a, b) => {
    const mcA = a.marketCapUsd ?? -1;
    const mcB = b.marketCapUsd ?? -1;
    if (mcB !== mcA) return mcB - mcA;
    const rankA = a.marketCapRank ?? Number.MAX_SAFE_INTEGER;
    const rankB = b.marketCapRank ?? Number.MAX_SAFE_INTEGER;
    if (rankA !== rankB) return rankA - rankB;
    return a.providerAssetId.localeCompare(b.providerAssetId);
  });

  const seenIds = new Set<string>();
  const seenSymbols = new Set<string>();
  const unique: T[] = [];
  const duplicates: T[] = [];

  for (const item of sorted) {
    const normId = item.providerAssetId.trim().toLowerCase();
    const normSym = item.symbol.trim().toUpperCase();
    if (seenIds.has(normId) || seenSymbols.has(normSym)) {
      duplicates.push(item);
      continue;
    }
    seenIds.add(normId);
    seenSymbols.add(normSym);
    unique.push(item);
  }

  return { unique, duplicates };
}
