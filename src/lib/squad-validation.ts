import type { Coin, CoinCategory } from '@/types';
import { isStablecoinAsset } from './stablecoins';
import { TEAM_BUDGET, TEAM_SIZE, TIER_NUMBERS, isTierNumber, type TierNumber } from './tiers';

/**
 * Five-tier team rules (same for every competition length):
 * - exactly 5 coins
 * - exactly one coin from each of the 5 tiers
 * - total salary at most 500
 * - one captain (2x) chosen from the 5
 * All 5 coins score; there are no substitutes.
 */
export const SQUAD_BUDGET_FP = TEAM_BUDGET;
export const SQUAD_MIN_SIZE = TEAM_SIZE;
export const SQUAD_MAX_SIZE = TEAM_SIZE;
/** Display labels kept for coin metadata; team slots are tiers, not categories. */
export const CATEGORIES: CoinCategory[] = ['L1', 'L2', 'DeFi', 'Gaming', 'RWA'];

export interface ValidationResult {
  isValid: boolean;
  errors: ValidationError[];
  warnings: ValidationWarning[];
  totalFP: number;
  /** Tiers that already have a coin selected. */
  filledTiers: TierNumber[];
  /** Tiers that still need a coin. */
  missingTiers: TierNumber[];
}

export interface ValidationError {
  code: ValidationErrorCode;
  message: string;
  coinId?: string;
  tier?: TierNumber;
}

export interface ValidationWarning {
  code: ValidationWarningCode;
  message: string;
  coinId?: string;
}

export type ValidationErrorCode =
  | 'DUPLICATE_COIN'
  | 'BUDGET_EXCEEDED'
  | 'MISSING_FP_PRICE'
  | 'INVALID_CAPTAIN'
  | 'SQUAD_LOCKED'
  | 'INVALID_SQUAD_SIZE'
  | 'COIN_NOT_ACTIVE'
  | 'COIN_NOT_FOUND'
  | 'COIN_NOT_TIERED'
  | 'DUPLICATE_TIER'
  | 'MISSING_TIER'
  | 'STABLECOIN_EXCLUDED'
  | 'SQUAD_TOO_LARGE'
  | 'SQUAD_EMPTY';

export type ValidationWarningCode = 'CLOSE_TO_BUDGET';

export interface SquadValidationInput {
  selectedCoinIds: string[];
  captainCoinId: string | null;
  availableCoins: Coin[];
  budgetFp?: number;
  isLocked?: boolean;
}

export function validateSquad(input: SquadValidationInput): ValidationResult {
  const { selectedCoinIds, captainCoinId, availableCoins } = input;
  const budgetFp = input.budgetFp ?? SQUAD_BUDGET_FP;
  const errors: ValidationError[] = [];
  const warnings: ValidationWarning[] = [];
  let totalFP = 0;

  if (input.isLocked) {
    errors.push({ code: 'SQUAD_LOCKED', message: 'Locked competition squads are immutable and cannot be modified.' });
  }

  const coinMap = new Map(availableCoins.map((c) => [c.id, c]));
  const uniqueIds = new Set(selectedCoinIds);

  if (selectedCoinIds.length === 0) {
    errors.push({ code: 'SQUAD_EMPTY', message: `Select ${TEAM_SIZE} coins, one from each tier.` });
  } else if (selectedCoinIds.length < TEAM_SIZE) {
    errors.push({ code: 'INVALID_SQUAD_SIZE', message: `A team needs exactly ${TEAM_SIZE} coins (currently ${selectedCoinIds.length}).` });
  } else if (selectedCoinIds.length > TEAM_SIZE) {
    errors.push({ code: 'SQUAD_TOO_LARGE', message: `A team can have at most ${TEAM_SIZE} coins (currently ${selectedCoinIds.length}).` });
  }

  if (uniqueIds.size !== selectedCoinIds.length) {
    const seen = new Set<string>();
    for (const id of selectedCoinIds) {
      if (seen.has(id)) {
        const coin = coinMap.get(id);
        errors.push({ code: 'DUPLICATE_COIN', message: `Coin ${coin?.symbol || id} is selected more than once.`, coinId: id });
      }
      seen.add(id);
    }
  }

  const coinsByTier = new Map<TierNumber, Coin[]>();
  for (const coinId of uniqueIds) {
    const coin = coinMap.get(coinId);
    if (!coin) {
      errors.push({ code: 'COIN_NOT_FOUND', message: `Coin ${coinId} not found in catalogue.`, coinId });
      continue;
    }
    if (isStablecoinAsset({ symbol: coin.symbol, name: coin.name, providerAssetId: coin.coingeckoId })) {
      errors.push({ code: 'STABLECOIN_EXCLUDED', message: `Stablecoin ${coin.symbol} is not allowed in fantasy squads.`, coinId });
      continue;
    }
    if (!coin.isActive) {
      errors.push({ code: 'COIN_NOT_ACTIVE', message: `Coin ${coin.symbol} is not active for selection.`, coinId });
      continue;
    }
    if (!isTierNumber(coin.tier)) {
      errors.push({ code: 'COIN_NOT_TIERED', message: `${coin.symbol} is not in the top 100 eligible coins, so it has no tier.`, coinId });
      continue;
    }
    if (coin.fpPrice === null || coin.fpPrice === undefined || coin.fpPrice <= 0) {
      errors.push({ code: 'MISSING_FP_PRICE', message: `Coin ${coin.symbol} does not have an approved salary.`, coinId });
      continue;
    }
    totalFP += coin.fpPrice;
    const list = coinsByTier.get(coin.tier) ?? [];
    list.push(coin);
    coinsByTier.set(coin.tier, list);
  }

  for (const [tier, tierCoins] of coinsByTier) {
    if (tierCoins.length > 1) {
      errors.push({
        code: 'DUPLICATE_TIER',
        message: `Only one coin per tier: Tier ${tier} has ${tierCoins.map((c) => c.symbol).join(' and ')}.`,
        tier,
      });
    }
  }

  const filledTiers = TIER_NUMBERS.filter((t) => coinsByTier.has(t));
  const missingTiers = TIER_NUMBERS.filter((t) => !coinsByTier.has(t));
  if (selectedCoinIds.length > 0 && missingTiers.length > 0) {
    errors.push({
      code: 'MISSING_TIER',
      message: `Pick one coin from ${missingTiers.length === 1 ? 'Tier' : 'Tiers'} ${missingTiers.join(', ')}.`,
    });
  }

  if (totalFP > budgetFp) {
    errors.push({ code: 'BUDGET_EXCEEDED', message: `Team exceeds the budget: ${totalFP} > ${budgetFp} points.` });
  } else if (totalFP > budgetFp * 0.95 && selectedCoinIds.length > 0) {
    warnings.push({ code: 'CLOSE_TO_BUDGET', message: `Team is close to the budget limit: ${totalFP} / ${budgetFp} points.` });
  }

  if (selectedCoinIds.length > 0) {
    if (!captainCoinId) {
      errors.push({ code: 'INVALID_CAPTAIN', message: 'A captain must be selected.' });
    } else if (!uniqueIds.has(captainCoinId)) {
      errors.push({ code: 'INVALID_CAPTAIN', message: 'Captain must be one of the selected coins.', coinId: captainCoinId });
    }
  }

  return { isValid: errors.length === 0, errors, warnings, totalFP, filledTiers, missingTiers };
}

export function calculateSquadFP(selectedCoinIds: string[], availableCoins: Coin[]): number {
  const coinMap = new Map(availableCoins.map((c) => [c.id, c]));
  let total = 0;
  for (const coinId of new Set(selectedCoinIds)) {
    const coin = coinMap.get(coinId);
    if (coin && coin.fpPrice !== null && coin.fpPrice !== undefined && coin.fpPrice > 0) total += coin.fpPrice;
  }
  return total;
}

export function isSquadComplete(selectedCoinIds: string[], captainCoinId: string | null): boolean {
  if (new Set(selectedCoinIds).size !== TEAM_SIZE) return false;
  if (!captainCoinId) return false;
  return selectedCoinIds.includes(captainCoinId);
}

export function getValidationSummary(result: ValidationResult): string {
  if (result.isValid) return `Team valid: ${result.totalFP} / ${SQUAD_BUDGET_FP} points`;
  return `Team invalid: ${result.errors.map((e) => e.message).join('; ')}`;
}
