/**
 * Deterministic, versioned market-cap -> FP pricing.
 * No per-coin hardcoding. Same inputs + same version => same output.
 */

export const FP_PRICING_VERSION = 'mcap_log_v1' as const;

export type FpPricingVersion = typeof FP_PRICING_VERSION;

export interface FpPricingConfig {
  version: FpPricingVersion;
  minFp: number; // inclusive
  maxFp: number; // inclusive, must be <= 700
  // Calibration bounds in USD market cap. These are configuration inputs, not coin-specific prices.
  // marketCap <= minMarketCapUsd => minFp (after clamp/round rules)
  // marketCap >= maxMarketCapUsd => maxFp
  minMarketCapUsd: number;
  maxMarketCapUsd: number;
}

export interface FpPricingInput {
  assetId: string; // stable provider ID
  marketCapUsd: number | null | undefined;
}

export interface FpPricingResult {
  assetId: string;
  fpPrice: number;
  version: FpPricingVersion;
  marketCapUsd: number;
  minMarketCapUsd: number;
  maxMarketCapUsd: number;
  minFp: number;
  maxFp: number;
}

export const DEFAULT_FP_PRICING_CONFIG: FpPricingConfig = {
  version: FP_PRICING_VERSION,
  minFp: 1,
  maxFp: 700,
  // Conservative defaults; configurable via env/app config. Documented.
  minMarketCapUsd: 10_000_000, // 10M
  maxMarketCapUsd: 2_000_000_000_000, // 2T
};

export class FpPricingError extends Error {
  code: 'INVALID_MARKET_CAP' | 'INVALID_CONFIG';
  constructor(code: FpPricingError['code'], message: string) {
    super(message);
    this.code = code;
  }
}

function assertConfig(config: FpPricingConfig): void {
  if (config.version !== FP_PRICING_VERSION) throw new FpPricingError('INVALID_CONFIG', 'Unsupported FP pricing version');
  if (!Number.isInteger(config.minFp) || !Number.isInteger(config.maxFp)) throw new FpPricingError('INVALID_CONFIG', 'FP bounds must be integers');
  if (config.minFp < 1) throw new FpPricingError('INVALID_CONFIG', 'minFp must be >= 1');
  if (config.maxFp > 700) throw new FpPricingError('INVALID_CONFIG', 'maxFp must be <= 700');
  if (config.minFp > config.maxFp) throw new FpPricingError('INVALID_CONFIG', 'minFp must be <= maxFp');
  if (!Number.isFinite(config.minMarketCapUsd) || !Number.isFinite(config.maxMarketCapUsd) || config.minMarketCapUsd <= 0 || config.maxMarketCapUsd <= 0) {
    throw new FpPricingError('INVALID_CONFIG', 'Market cap bounds must be positive finite numbers');
  }
  if (config.minMarketCapUsd >= config.maxMarketCapUsd) throw new FpPricingError('INVALID_CONFIG', 'minMarketCapUsd must be < maxMarketCapUsd');
}

export function calculateFpPrice(input: FpPricingInput, config: FpPricingConfig = DEFAULT_FP_PRICING_CONFIG): FpPricingResult {
  assertConfig(config);
  const mc = input.marketCapUsd;
  if (mc === null || mc === undefined || !Number.isFinite(mc) || mc <= 0) {
    throw new FpPricingError('INVALID_MARKET_CAP', `Missing or invalid market cap for asset ${input.assetId}`);
  }

  const logMc = Math.log10(mc);
  const logMin = Math.log10(config.minMarketCapUsd);
  const logMax = Math.log10(config.maxMarketCapUsd);
  const ratio = (logMc - logMin) / (logMax - logMin);
  const clampedRatio = Math.min(1, Math.max(0, ratio));
  const raw = config.minFp + clampedRatio * (config.maxFp - config.minFp);
  // Deterministic rounding: nearest integer, half up.
  const rounded = Math.round(raw);
  const fpPrice = Math.min(config.maxFp, Math.max(config.minFp, rounded));

  return {
    assetId: input.assetId,
    fpPrice,
    version: config.version,
    marketCapUsd: mc,
    minMarketCapUsd: config.minMarketCapUsd,
    maxMarketCapUsd: config.maxMarketCapUsd,
    minFp: config.minFp,
    maxFp: config.maxFp,
  };
}

export function calculateFpPrices(inputs: FpPricingInput[], config: FpPricingConfig = DEFAULT_FP_PRICING_CONFIG): FpPricingResult[] {
  // Pure/deterministic for same input ordering/content; callers should sort by assetId before persisting snapshots.
  return inputs.map((i) => calculateFpPrice(i, config));
}
