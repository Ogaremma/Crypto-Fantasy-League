import { roundPoints, DEFAULT_CAPTAIN_MULTIPLIER } from './scoring';

/**
 * Candidate scoring formula evaluation & synthetic regime backtesting harness.
 *
 * IMPORTANT: The bundled scenarios below are SYNTHETIC market regime simulations
 * designed to stress-test mathematical properties (flexible squad size fairness,
 * outlier/pump resilience, wash-trading resistance, and captain impact).
 * They are NOT a substitute for historical OHLCV market data backtesting.
 */

export type MarketRegime = 'bull' | 'bear' | 'sideways' | 'crash' | 'pump_manipulation';

export type CandidateFormulaId =
  | 'raw_sum_v1'
  | 'winsorized_mean_v2'
  | 'risk_adjusted_mean_v2'
  | 'volume_boosted_sum_v1';

export interface SimulatedAssetPerformance {
  coinId: string;
  symbol: string;
  capBucket: 'large' | 'mid' | 'small';
  fpPrice: number;
  priceChangePct: number;
  marketCapChangePct: number;
  volumeChangePct: number;
  /** Optional intra-period realized volatility (%) */
  volatilityPct: number;
  isManipulatedPump?: boolean;
}

export interface SimulatedSquad {
  name: string;
  archetype: 'large_cap_3' | 'balanced_5' | 'small_cap_10' | 'single_asset_1' | 'pump_chaser';
  starters: Array<{ coinId: string; isCaptain: boolean }>;
  substitutes?: string[];
}

export interface FormulaConfig {
  captainMultiplier: number;
  /** Winsorization bounds for single-asset % return */
  minReturnCapPct: number;
  maxReturnCapPct: number;
  /** Stability penalty weight for volatility above threshold */
  volatilityThresholdPct: number;
  volatilityPenaltyWeight: number;
}

export const DEFAULT_CANDIDATE_CONFIG: FormulaConfig = {
  captainMultiplier: DEFAULT_CAPTAIN_MULTIPLIER,
  minReturnCapPct: -50,
  maxReturnCapPct: 100,
  volatilityThresholdPct: 15,
  volatilityPenaltyWeight: 0.15,
};

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

export function evaluateCandidateFormula(
  formula: CandidateFormulaId,
  squad: SimulatedSquad,
  marketByCoinId: ReadonlyMap<string, SimulatedAssetPerformance>,
  config: FormulaConfig = DEFAULT_CANDIDATE_CONFIG
): number {
  if (squad.starters.length === 0) return 0;

  let numerator = 0;
  let totalWeight = 0;

  for (const pick of squad.starters) {
    const perf = marketByCoinId.get(pick.coinId);
    if (!perf) continue;
    const weight = pick.isCaptain ? config.captainMultiplier : 1;
    totalWeight += weight;

    if (formula === 'raw_sum_v1') {
      numerator += perf.priceChangePct * weight;
    } else if (formula === 'winsorized_mean_v2') {
      const capped = clamp(perf.priceChangePct, config.minReturnCapPct, config.maxReturnCapPct);
      numerator += capped * weight;
    } else if (formula === 'risk_adjusted_mean_v2') {
      const capped = clamp(perf.priceChangePct, config.minReturnCapPct, config.maxReturnCapPct);
      const excessVol = Math.max(0, perf.volatilityPct - config.volatilityThresholdPct);
      const adjusted = capped - excessVol * config.volatilityPenaltyWeight;
      numerator += adjusted * weight;
    } else if (formula === 'volume_boosted_sum_v1') {
      // Benchmark anti-pattern: adds 0.05 * volumeChangePct (demonstrates wash-trading vulnerability)
      const volBonus = perf.volumeChangePct * 0.05;
      numerator += (perf.priceChangePct + volBonus) * weight;
    }
  }

  if (formula === 'raw_sum_v1' || formula === 'volume_boosted_sum_v1') {
    return roundPoints(numerator);
  }
  return totalWeight > 0 ? roundPoints(numerator / totalWeight) : 0;
}

export function buildSyntheticRegimeMarkets(): Record<MarketRegime, SimulatedAssetPerformance[]> {
  return {
    bull: [
      { coinId: 'btc', symbol: 'BTC', capBucket: 'large', fpPrice: 240, priceChangePct: 12, marketCapChangePct: 12.1, volumeChangePct: 25, volatilityPct: 10 },
      { coinId: 'eth', symbol: 'ETH', capBucket: 'large', fpPrice: 205, priceChangePct: 16, marketCapChangePct: 16.0, volumeChangePct: 30, volatilityPct: 13 },
      { coinId: 'sol', symbol: 'SOL', capBucket: 'large', fpPrice: 180, priceChangePct: 22, marketCapChangePct: 22.3, volumeChangePct: 40, volatilityPct: 17 },
      { coinId: 'mid1', symbol: 'LINK', capBucket: 'mid', fpPrice: 130, priceChangePct: 18, marketCapChangePct: 18.2, volumeChangePct: 35, volatilityPct: 16 },
      { coinId: 'mid2', symbol: 'UNI', capBucket: 'mid', fpPrice: 120, priceChangePct: 15, marketCapChangePct: 15.1, volumeChangePct: 20, volatilityPct: 15 },
      { coinId: 'sm1', symbol: 'SM1', capBucket: 'small', fpPrice: 55, priceChangePct: 24, marketCapChangePct: 24.4, volumeChangePct: 50, volatilityPct: 28 },
      { coinId: 'sm2', symbol: 'SM2', capBucket: 'small', fpPrice: 55, priceChangePct: 19, marketCapChangePct: 19.2, volumeChangePct: 45, volatilityPct: 25 },
      { coinId: 'sm3', symbol: 'SM3', capBucket: 'small', fpPrice: 55, priceChangePct: 14, marketCapChangePct: 14.0, volumeChangePct: 30, volatilityPct: 22 },
      { coinId: 'sm4', symbol: 'SM4', capBucket: 'small', fpPrice: 55, priceChangePct: 21, marketCapChangePct: 21.1, volumeChangePct: 40, volatilityPct: 26 },
      { coinId: 'sm5', symbol: 'SM5', capBucket: 'small', fpPrice: 55, priceChangePct: 17, marketCapChangePct: 17.3, volumeChangePct: 35, volatilityPct: 24 },
      { coinId: 'sm6', symbol: 'SM6', capBucket: 'small', fpPrice: 55, priceChangePct: 11, marketCapChangePct: 11.0, volumeChangePct: 20, volatilityPct: 20 },
      { coinId: 'sm7', symbol: 'SM7', capBucket: 'small', fpPrice: 55, priceChangePct: 26, marketCapChangePct: 26.2, volumeChangePct: 55, volatilityPct: 30 },
      { coinId: 'sm8', symbol: 'SM8', capBucket: 'small', fpPrice: 55, priceChangePct: 9, marketCapChangePct: 9.1, volumeChangePct: 15, volatilityPct: 19 },
      { coinId: 'sm9', symbol: 'SM9', capBucket: 'small', fpPrice: 55, priceChangePct: 15, marketCapChangePct: 15.0, volumeChangePct: 25, volatilityPct: 23 },
      { coinId: 'sm10', symbol: 'SM10', capBucket: 'small', fpPrice: 55, priceChangePct: 18, marketCapChangePct: 18.0, volumeChangePct: 30, volatilityPct: 25 },
    ],
    bear: [
      { coinId: 'btc', symbol: 'BTC', capBucket: 'large', fpPrice: 240, priceChangePct: -8, marketCapChangePct: -8.0, volumeChangePct: -10, volatilityPct: 12 },
      { coinId: 'eth', symbol: 'ETH', capBucket: 'large', fpPrice: 205, priceChangePct: -12, marketCapChangePct: -12.1, volumeChangePct: -15, volatilityPct: 15 },
      { coinId: 'sol', symbol: 'SOL', capBucket: 'large', fpPrice: 180, priceChangePct: -15, marketCapChangePct: -15.2, volumeChangePct: -18, volatilityPct: 19 },
      { coinId: 'mid1', symbol: 'LINK', capBucket: 'mid', fpPrice: 130, priceChangePct: -14, marketCapChangePct: -14.0, volumeChangePct: -20, volatilityPct: 18 },
      { coinId: 'mid2', symbol: 'UNI', capBucket: 'mid', fpPrice: 120, priceChangePct: -16, marketCapChangePct: -16.1, volumeChangePct: -22, volatilityPct: 20 },
      { coinId: 'sm1', symbol: 'SM1', capBucket: 'small', fpPrice: 55, priceChangePct: -22, marketCapChangePct: -22.2, volumeChangePct: -35, volatilityPct: 30 },
      { coinId: 'sm2', symbol: 'SM2', capBucket: 'small', fpPrice: 55, priceChangePct: -19, marketCapChangePct: -19.0, volumeChangePct: -30, volatilityPct: 27 },
      { coinId: 'sm3', symbol: 'SM3', capBucket: 'small', fpPrice: 55, priceChangePct: -25, marketCapChangePct: -25.1, volumeChangePct: -40, volatilityPct: 32 },
      { coinId: 'sm4', symbol: 'SM4', capBucket: 'small', fpPrice: 55, priceChangePct: -18, marketCapChangePct: -18.0, volumeChangePct: -28, volatilityPct: 25 },
      { coinId: 'sm5', symbol: 'SM5', capBucket: 'small', fpPrice: 55, priceChangePct: -21, marketCapChangePct: -21.1, volumeChangePct: -32, volatilityPct: 28 },
      { coinId: 'sm6', symbol: 'SM6', capBucket: 'small', fpPrice: 55, priceChangePct: -15, marketCapChangePct: -15.0, volumeChangePct: -25, volatilityPct: 22 },
      { coinId: 'sm7', symbol: 'SM7', capBucket: 'small', fpPrice: 55, priceChangePct: -28, marketCapChangePct: -28.0, volumeChangePct: -45, volatilityPct: 35 },
      { coinId: 'sm8', symbol: 'SM8', capBucket: 'small', fpPrice: 55, priceChangePct: -17, marketCapChangePct: -17.0, volumeChangePct: -26, volatilityPct: 24 },
      { coinId: 'sm9', symbol: 'SM9', capBucket: 'small', fpPrice: 55, priceChangePct: -20, marketCapChangePct: -20.0, volumeChangePct: -30, volatilityPct: 27 },
      { coinId: 'sm10', symbol: 'SM10', capBucket: 'small', fpPrice: 55, priceChangePct: -23, marketCapChangePct: -23.0, volumeChangePct: -34, volatilityPct: 29 },
    ],
    sideways: [
      { coinId: 'btc', symbol: 'BTC', capBucket: 'large', fpPrice: 240, priceChangePct: 1.2, marketCapChangePct: 1.2, volumeChangePct: -5, volatilityPct: 4 },
      { coinId: 'eth', symbol: 'ETH', capBucket: 'large', fpPrice: 205, priceChangePct: -0.8, marketCapChangePct: -0.8, volumeChangePct: -8, volatilityPct: 5 },
      { coinId: 'sol', symbol: 'SOL', capBucket: 'large', fpPrice: 180, priceChangePct: 2.5, marketCapChangePct: 2.6, volumeChangePct: 4, volatilityPct: 8 },
      { coinId: 'mid1', symbol: 'LINK', capBucket: 'mid', fpPrice: 130, priceChangePct: 0.4, marketCapChangePct: 0.4, volumeChangePct: -3, volatilityPct: 7 },
      { coinId: 'mid2', symbol: 'UNI', capBucket: 'mid', fpPrice: 120, priceChangePct: -1.1, marketCapChangePct: -1.1, volumeChangePct: -6, volatilityPct: 8 },
      { coinId: 'sm1', symbol: 'SM1', capBucket: 'small', fpPrice: 55, priceChangePct: 3.0, marketCapChangePct: 3.1, volumeChangePct: 10, volatilityPct: 16 },
      { coinId: 'sm2', symbol: 'SM2', capBucket: 'small', fpPrice: 55, priceChangePct: -2.4, marketCapChangePct: -2.4, volumeChangePct: -12, volatilityPct: 15 },
      { coinId: 'sm3', symbol: 'SM3', capBucket: 'small', fpPrice: 55, priceChangePct: 1.5, marketCapChangePct: 1.5, volumeChangePct: 5, volatilityPct: 14 },
      { coinId: 'sm4', symbol: 'SM4', capBucket: 'small', fpPrice: 55, priceChangePct: -1.8, marketCapChangePct: -1.8, volumeChangePct: -9, volatilityPct: 15 },
      { coinId: 'sm5', symbol: 'SM5', capBucket: 'small', fpPrice: 55, priceChangePct: 0.7, marketCapChangePct: 0.7, volumeChangePct: 2, volatilityPct: 13 },
      { coinId: 'sm6', symbol: 'SM6', capBucket: 'small', fpPrice: 55, priceChangePct: -0.5, marketCapChangePct: -0.5, volumeChangePct: -4, volatilityPct: 12 },
      { coinId: 'sm7', symbol: 'SM7', capBucket: 'small', fpPrice: 55, priceChangePct: 2.1, marketCapChangePct: 2.1, volumeChangePct: 8, volatilityPct: 17 },
      { coinId: 'sm8', symbol: 'SM8', capBucket: 'small', fpPrice: 55, priceChangePct: -2.0, marketCapChangePct: -2.0, volumeChangePct: -10, volatilityPct: 16 },
      { coinId: 'sm9', symbol: 'SM9', capBucket: 'small', fpPrice: 55, priceChangePct: 0.9, marketCapChangePct: 0.9, volumeChangePct: 3, volatilityPct: 14 },
      { coinId: 'sm10', symbol: 'SM10', capBucket: 'small', fpPrice: 55, priceChangePct: -0.9, marketCapChangePct: -0.9, volumeChangePct: -5, volatilityPct: 14 },
    ],
    crash: [
      { coinId: 'btc', symbol: 'BTC', capBucket: 'large', fpPrice: 240, priceChangePct: -25, marketCapChangePct: -25.0, volumeChangePct: 120, volatilityPct: 30 },
      { coinId: 'eth', symbol: 'ETH', capBucket: 'large', fpPrice: 205, priceChangePct: -32, marketCapChangePct: -32.1, volumeChangePct: 140, volatilityPct: 36 },
      { coinId: 'sol', symbol: 'SOL', capBucket: 'large', fpPrice: 180, priceChangePct: -38, marketCapChangePct: -38.2, volumeChangePct: 150, volatilityPct: 42 },
      { coinId: 'mid1', symbol: 'LINK', capBucket: 'mid', fpPrice: 130, priceChangePct: -40, marketCapChangePct: -40.0, volumeChangePct: 110, volatilityPct: 44 },
      { coinId: 'mid2', symbol: 'UNI', capBucket: 'mid', fpPrice: 120, priceChangePct: -44, marketCapChangePct: -44.1, volumeChangePct: 105, volatilityPct: 46 },
      { coinId: 'sm1', symbol: 'SM1', capBucket: 'small', fpPrice: 55, priceChangePct: -55, marketCapChangePct: -55.0, volumeChangePct: 80, volatilityPct: 60 },
      { coinId: 'sm2', symbol: 'SM2', capBucket: 'small', fpPrice: 55, priceChangePct: -62, marketCapChangePct: -62.0, volumeChangePct: 75, volatilityPct: 65 },
      { coinId: 'sm3', symbol: 'SM3', capBucket: 'small', fpPrice: 55, priceChangePct: -58, marketCapChangePct: -58.0, volumeChangePct: 70, volatilityPct: 62 },
      { coinId: 'sm4', symbol: 'SM4', capBucket: 'small', fpPrice: 55, priceChangePct: -50, marketCapChangePct: -50.0, volumeChangePct: 90, volatilityPct: 55 },
      { coinId: 'sm5', symbol: 'SM5', capBucket: 'small', fpPrice: 55, priceChangePct: -65, marketCapChangePct: -65.0, volumeChangePct: 60, volatilityPct: 68 },
      { coinId: 'sm6', symbol: 'SM6', capBucket: 'small', fpPrice: 55, priceChangePct: -52, marketCapChangePct: -52.0, volumeChangePct: 85, volatilityPct: 58 },
      { coinId: 'sm7', symbol: 'SM7', capBucket: 'small', fpPrice: 55, priceChangePct: -70, marketCapChangePct: -70.0, volumeChangePct: 50, volatilityPct: 72 },
      { coinId: 'sm8', symbol: 'SM8', capBucket: 'small', fpPrice: 55, priceChangePct: -48, marketCapChangePct: -48.0, volumeChangePct: 95, volatilityPct: 54 },
      { coinId: 'sm9', symbol: 'SM9', capBucket: 'small', fpPrice: 55, priceChangePct: -60, marketCapChangePct: -60.0, volumeChangePct: 65, volatilityPct: 64 },
      { coinId: 'sm10', symbol: 'SM10', capBucket: 'small', fpPrice: 55, priceChangePct: -56, marketCapChangePct: -56.0, volumeChangePct: 72, volatilityPct: 60 },
    ],
    pump_manipulation: [
      { coinId: 'btc', symbol: 'BTC', capBucket: 'large', fpPrice: 240, priceChangePct: 6, marketCapChangePct: 6.0, volumeChangePct: 12, volatilityPct: 7 },
      { coinId: 'eth', symbol: 'ETH', capBucket: 'large', fpPrice: 205, priceChangePct: 8, marketCapChangePct: 8.1, volumeChangePct: 15, volatilityPct: 9 },
      { coinId: 'sol', symbol: 'SOL', capBucket: 'large', fpPrice: 180, priceChangePct: 10, marketCapChangePct: 10.2, volumeChangePct: 20, volatilityPct: 12 },
      { coinId: 'mid1', symbol: 'LINK', capBucket: 'mid', fpPrice: 130, priceChangePct: 7, marketCapChangePct: 7.0, volumeChangePct: 14, volatilityPct: 10 },
      { coinId: 'mid2', symbol: 'UNI', capBucket: 'mid', fpPrice: 120, priceChangePct: 5, marketCapChangePct: 5.0, volumeChangePct: 10, volatilityPct: 9 },
      { coinId: 'sm1', symbol: 'PUMPX', capBucket: 'small', fpPrice: 55, priceChangePct: 400, marketCapChangePct: 400.0, volumeChangePct: 900, volatilityPct: 180, isManipulatedPump: true },
      { coinId: 'sm2', symbol: 'SM2', capBucket: 'small', fpPrice: 55, priceChangePct: 4, marketCapChangePct: 4.0, volumeChangePct: 8, volatilityPct: 14 },
      { coinId: 'sm3', symbol: 'SM3', capBucket: 'small', fpPrice: 55, priceChangePct: 2, marketCapChangePct: 2.0, volumeChangePct: 5, volatilityPct: 13 },
      { coinId: 'sm4', symbol: 'SM4', capBucket: 'small', fpPrice: 55, priceChangePct: 6, marketCapChangePct: 6.0, volumeChangePct: 10, volatilityPct: 15 },
      { coinId: 'sm5', symbol: 'SM5', capBucket: 'small', fpPrice: 55, priceChangePct: 3, marketCapChangePct: 3.0, volumeChangePct: 6, volatilityPct: 14 },
      { coinId: 'sm6', symbol: 'SM6', capBucket: 'small', fpPrice: 55, priceChangePct: 5, marketCapChangePct: 5.0, volumeChangePct: 9, volatilityPct: 15 },
      { coinId: 'sm7', symbol: 'SM7', capBucket: 'small', fpPrice: 55, priceChangePct: 1, marketCapChangePct: 1.0, volumeChangePct: 3, volatilityPct: 12 },
      { coinId: 'sm8', symbol: 'SM8', capBucket: 'small', fpPrice: 55, priceChangePct: 4, marketCapChangePct: 4.0, volumeChangePct: 7, volatilityPct: 14 },
      { coinId: 'sm9', symbol: 'SM9', capBucket: 'small', fpPrice: 55, priceChangePct: 3, marketCapChangePct: 3.0, volumeChangePct: 6, volatilityPct: 13 },
      { coinId: 'sm10', symbol: 'SM10', capBucket: 'small', fpPrice: 55, priceChangePct: 2, marketCapChangePct: 2.0, volumeChangePct: 5, volatilityPct: 13 },
    ],
  };
}

export function buildBenchmarkSquads(): SimulatedSquad[] {
  return [
    {
      name: 'Large-Cap Core (3 starters)',
      archetype: 'large_cap_3',
      starters: [
        { coinId: 'btc', isCaptain: true },
        { coinId: 'eth', isCaptain: false },
        { coinId: 'sol', isCaptain: false },
      ],
    },
    {
      name: 'Balanced Mix (5 starters)',
      archetype: 'balanced_5',
      starters: [
        { coinId: 'eth', isCaptain: true },
        { coinId: 'mid1', isCaptain: false },
        { coinId: 'mid2', isCaptain: false },
        { coinId: 'sm2', isCaptain: false },
        { coinId: 'sm3', isCaptain: false },
      ],
    },
    {
      name: 'Small-Cap Wide (10 starters)',
      archetype: 'small_cap_10',
      starters: [
        { coinId: 'sm1', isCaptain: true },
        { coinId: 'sm2', isCaptain: false },
        { coinId: 'sm3', isCaptain: false },
        { coinId: 'sm4', isCaptain: false },
        { coinId: 'sm5', isCaptain: false },
        { coinId: 'sm6', isCaptain: false },
        { coinId: 'sm7', isCaptain: false },
        { coinId: 'sm8', isCaptain: false },
        { coinId: 'sm9', isCaptain: false },
        { coinId: 'sm10', isCaptain: false },
      ],
    },
    {
      name: 'Single Asset All-In (1 starter)',
      archetype: 'single_asset_1',
      starters: [{ coinId: 'btc', isCaptain: true }],
    },
    {
      name: 'Pump Chaser (3 starters, PUMPX captain)',
      archetype: 'pump_chaser',
      starters: [
        { coinId: 'sm1', isCaptain: true },
        { coinId: 'sm2', isCaptain: false },
        { coinId: 'sm3', isCaptain: false },
      ],
    },
  ];
}

export interface BacktestRegimeReport {
  regime: MarketRegime;
  formula: CandidateFormulaId;
  rankings: Array<{ squadName: string; archetype: SimulatedSquad['archetype']; score: number; rank: number }>;
}

export interface BacktestSuiteResult {
  dataSource: 'synthetic_scenario_simulation';
  isHistoricallyValidated: false;
  caveat: string;
  reports: BacktestRegimeReport[];
}

export function runScoringBacktestSuite(
  config: FormulaConfig = DEFAULT_CANDIDATE_CONFIG
): BacktestSuiteResult {
  const markets = buildSyntheticRegimeMarkets();
  const squads = buildBenchmarkSquads();
  const formulas: CandidateFormulaId[] = [
    'raw_sum_v1',
    'winsorized_mean_v2',
    'risk_adjusted_mean_v2',
    'volume_boosted_sum_v1',
  ];
  const regimes: MarketRegime[] = ['bull', 'bear', 'sideways', 'crash', 'pump_manipulation'];

  const reports: BacktestRegimeReport[] = [];

  for (const regime of regimes) {
    const marketMap = new Map(markets[regime].map((a) => [a.coinId, a]));
    for (const formula of formulas) {
      const scored = squads
        .map((s) => ({
          squadName: s.name,
          archetype: s.archetype,
          score: evaluateCandidateFormula(formula, s, marketMap, config),
        }))
        .sort((a, b) => b.score - a.score || a.squadName.localeCompare(b.squadName));

      const rankings = scored.map((row, i) => ({ ...row, rank: i + 1 }));
      reports.push({ regime, formula, rankings });
    }
  }

  return {
    dataSource: 'synthetic_scenario_simulation',
    isHistoricallyValidated: false,
    caveat:
      'Results are generated from synthetic stress-test scenarios, NOT historical OHLCV market data. Real historical backtesting is required before finalizing production scoring.',
    reports,
  };
}
