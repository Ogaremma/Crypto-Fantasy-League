export const SCORING_FORMULA_VERSION = 'pct_change_v1' as const;
export const DEFAULT_POINTS_PER_PERCENT = 1;
export const DEFAULT_CAPTAIN_MULTIPLIER = 2;

export type ScoringFormulaVersion = typeof SCORING_FORMULA_VERSION;

export interface PriceSnapshotInput {
  coinId: string;
  priceUsd: number;
  capturedAt: string; // ISO timestamp
  source: string;
  snapshotId?: string;
  competitionId?: string;
  snapshotType: 'opening' | 'closing';
  isValid?: boolean;
}

export interface SquadScoreInputCoin {
  coinId: string;
  symbol?: string;
  isCaptain: boolean;
}

export interface CoinScoreBreakdown {
  coinId: string;
  symbol?: string;
  isCaptain: boolean;
  startPriceUsd: number;
  endPriceUsd: number;
  startCapturedAt: string;
  endCapturedAt: string;
  source: string;
  startSnapshotId?: string;
  endSnapshotId?: string;
  pctChange: number;
  basePoints: number;
  multiplier: number;
  points: number;
  scoringVersion: ScoringFormulaVersion;
}

export interface SquadScoreResult {
  totalPoints: number;
  breakdown: CoinScoreBreakdown[];
  scoringVersion: ScoringFormulaVersion;
}

export class ScoringError extends Error {
  code:
    | 'INVALID_PRICE'
    | 'MISSING_SNAPSHOT'
    | 'STALE_OR_INVALID_SNAPSHOT'
    | 'SNAPSHOT_MISMATCH'
    | 'INVALID_CONFIG';
  constructor(code: ScoringError['code'], message: string) {
    super(message);
    this.code = code;
  }
}

function assertFinitePositive(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new ScoringError('INVALID_PRICE', `${label} must be a finite number greater than 0`);
  }
}

export function roundPoints(value: number, decimals = 6): number {
  const factor = 10 ** decimals;
  // Deterministic rounding: round half away from zero
  const scaled = value * factor;
  const rounded = scaled >= 0 ? Math.round(scaled) : -Math.round(Math.abs(scaled));
  // Normalize -0
  const n = rounded / factor;
  return Object.is(n, -0) ? 0 : n;
}

/**
 * Snapshots captured from the same provider payload can share a timestamp.
 * Scoring requires the closing snapshot to be strictly after the opening one,
 * so nudge the closing timestamp forward by `minDeltaMs` when needed.
 */
export function ensureTimestampAfter(
  currentMs: number,
  priorMs: number | null | undefined,
  minDeltaMs = 1000
): number {
  if (priorMs === null || priorMs === undefined || !Number.isFinite(priorMs)) return currentMs;
  if (!Number.isFinite(currentMs)) return priorMs + minDeltaMs;
  return currentMs > priorMs ? currentMs : priorMs + minDeltaMs;
}

export function calculatePercentageChange(startPriceUsd: number, endPriceUsd: number): number {
  assertFinitePositive(startPriceUsd, 'startPriceUsd');
  assertFinitePositive(endPriceUsd, 'endPriceUsd');
  return ((endPriceUsd - startPriceUsd) / startPriceUsd) * 100;
}

export function scoreCoinPerformance(input: {
  coinId: string;
  symbol?: string;
  isCaptain: boolean;
  start: PriceSnapshotInput;
  end: PriceSnapshotInput;
  pointsPerPercent?: number;
  captainMultiplier?: number;
}): CoinScoreBreakdown {
  const pointsPerPercent = input.pointsPerPercent ?? DEFAULT_POINTS_PER_PERCENT;
  const captainMultiplier = input.captainMultiplier ?? DEFAULT_CAPTAIN_MULTIPLIER;
  if (!Number.isFinite(pointsPerPercent)) {
    throw new ScoringError('INVALID_CONFIG', 'pointsPerPercent must be finite');
  }
  if (!Number.isFinite(captainMultiplier) || captainMultiplier < 1) {
    throw new ScoringError('INVALID_CONFIG', 'captainMultiplier must be >= 1');
  }

  const { start, end } = input;
  if (start.coinId !== input.coinId || end.coinId !== input.coinId) {
    throw new ScoringError('SNAPSHOT_MISMATCH', 'Snapshot coinId does not match scored coin');
  }
  if (start.snapshotType !== 'opening' || end.snapshotType !== 'closing') {
    throw new ScoringError('SNAPSHOT_MISMATCH', 'Expected opening and closing snapshots');
  }
  if (start.isValid === false || end.isValid === false) {
    throw new ScoringError('STALE_OR_INVALID_SNAPSHOT', 'Price snapshot is marked invalid');
  }
  if (!start.capturedAt || !end.capturedAt) {
    throw new ScoringError('MISSING_SNAPSHOT', 'Snapshot timestamp is missing');
  }
  const startTs = Date.parse(start.capturedAt);
  const endTs = Date.parse(end.capturedAt);
  if (!Number.isFinite(startTs) || !Number.isFinite(endTs)) {
    throw new ScoringError('INVALID_PRICE', 'Snapshot timestamp is invalid');
  }
  if (endTs <= startTs) {
    throw new ScoringError('SNAPSHOT_MISMATCH', 'Closing snapshot must be after opening snapshot');
  }

  assertFinitePositive(start.priceUsd, 'start.priceUsd');
  assertFinitePositive(end.priceUsd, 'end.priceUsd');

  const pctChange = calculatePercentageChange(start.priceUsd, end.priceUsd);
  const basePoints = roundPoints(pctChange * pointsPerPercent);
  const multiplier = input.isCaptain ? captainMultiplier : 1;
  const points = roundPoints(basePoints * multiplier);

  return {
    coinId: input.coinId,
    symbol: input.symbol,
    isCaptain: input.isCaptain,
    startPriceUsd: start.priceUsd,
    endPriceUsd: end.priceUsd,
    startCapturedAt: start.capturedAt,
    endCapturedAt: end.capturedAt,
    source: end.source || start.source,
    startSnapshotId: start.snapshotId,
    endSnapshotId: end.snapshotId,
    pctChange: roundPoints(pctChange),
    basePoints,
    multiplier,
    points,
    scoringVersion: SCORING_FORMULA_VERSION,
  };
}

export function scoreSquad(input: {
  coins: SquadScoreInputCoin[];
  snapshots: PriceSnapshotInput[];
  pointsPerPercent?: number;
  captainMultiplier?: number;
}): SquadScoreResult {
  const snapshotsByKey = new Map<string, PriceSnapshotInput>();
  for (const s of input.snapshots) {
    snapshotsByKey.set(`${s.coinId}:${s.snapshotType}`, s);
  }

  const breakdown: CoinScoreBreakdown[] = [];
  for (const coin of input.coins) {
    const start = snapshotsByKey.get(`${coin.coinId}:opening`);
    const end = snapshotsByKey.get(`${coin.coinId}:closing`);
    if (!start || !end) {
      throw new ScoringError('MISSING_SNAPSHOT', `Missing opening/closing snapshot for coin ${coin.coinId}`);
    }
    breakdown.push(
      scoreCoinPerformance({
        coinId: coin.coinId,
        symbol: coin.symbol,
        isCaptain: coin.isCaptain,
        start,
        end,
        pointsPerPercent: input.pointsPerPercent,
        captainMultiplier: input.captainMultiplier,
      })
    );
  }

  const totalPoints = roundPoints(breakdown.reduce((sum, b) => sum + b.points, 0));
  return { totalPoints, breakdown, scoringVersion: SCORING_FORMULA_VERSION };
}
