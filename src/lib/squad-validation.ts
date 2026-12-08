import type { Coin, CoinCategory } from '@/types';
import { isStablecoinAsset } from './stablecoins';

export const SQUAD_BUDGET_FP = 700;
export const SQUAD_MIN_SIZE = 1;
export const SQUAD_MAX_SIZE = 20;
export const CATEGORIES: CoinCategory[] = ['L1', 'L2', 'DeFi', 'Gaming', 'RWA'];

export interface ValidationResult {
  isValid: boolean;
  errors: ValidationError[];
  warnings: ValidationWarning[];
  totalFP: number;
}

export interface ValidationError {
  code: ValidationErrorCode;
  message: string;
  coinId?: string;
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
  | 'INVALID_SQUAD_SIZE'
  | 'COIN_NOT_ACTIVE'
  | 'COIN_NOT_FOUND'
  | 'STABLECOIN_EXCLUDED'
  | 'SQUAD_TOO_LARGE'
  | 'SQUAD_EMPTY';

export type ValidationWarningCode = 'CLOSE_TO_BUDGET' | 'CAPTAIN_LOW_FP_PRICE';

export interface SquadValidationInput {
  selectedCoinIds: string[];
  captainCoinId: string | null;
  availableCoins: Coin[];
  minSize?: number;
  maxSize?: number;
  budgetFp?: number;
}

export function validateSquad(input: SquadValidationInput): ValidationResult {
  const { selectedCoinIds, captainCoinId, availableCoins } = input;
  const minSize = input.minSize ?? SQUAD_MIN_SIZE;
  const maxSize = input.maxSize ?? SQUAD_MAX_SIZE;
  const budgetFp = input.budgetFp ?? SQUAD_BUDGET_FP;
  const errors: ValidationError[] = [];
  const warnings: ValidationWarning[] = [];
  let totalFP = 0;

  const coinMap = new Map(availableCoins.map((c) => [c.id, c]));
  const uniqueIds = new Set(selectedCoinIds);

  if (selectedCoinIds.length === 0) {
    errors.push({ code: 'SQUAD_EMPTY', message: 'Select at least one cryptocurrency for your squad.' });
  } else if (selectedCoinIds.length < minSize) {
    errors.push({ code: 'INVALID_SQUAD_SIZE', message: `Squad must have at least ${minSize} coin${minSize === 1 ? '' : 's'} (currently ${selectedCoinIds.length}).` });
  }
  if (selectedCoinIds.length > maxSize) {
    errors.push({ code: 'SQUAD_TOO_LARGE', message: `Squad cannot have more than ${maxSize} coins (currently ${selectedCoinIds.length}).` });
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
    if (coin.fpPrice === null || coin.fpPrice === undefined || coin.fpPrice <= 0) {
      errors.push({ code: 'MISSING_FP_PRICE', message: `Coin ${coin.symbol} does not have an approved FP price.`, coinId });
      continue;
    }
    totalFP += coin.fpPrice;
  }

  if (totalFP > budgetFp) {
    errors.push({ code: 'BUDGET_EXCEEDED', message: `Squad exceeds budget: ${totalFP} FP > ${budgetFp} FP.` });
  } else if (totalFP > budgetFp * 0.9 && selectedCoinIds.length > 0) {
    warnings.push({ code: 'CLOSE_TO_BUDGET', message: `Squad is close to budget limit: ${totalFP} / ${budgetFp} FP.` });
  }

  if (selectedCoinIds.length > 0) {
    if (!captainCoinId) {
      errors.push({ code: 'INVALID_CAPTAIN', message: 'A captain must be selected.' });
    } else if (!uniqueIds.has(captainCoinId)) {
      errors.push({ code: 'INVALID_CAPTAIN', message: 'Captain must be one of the selected squad coins.', coinId: captainCoinId });
    } else {
      const captain = coinMap.get(captainCoinId);
      if (captain && captain.fpPrice !== null && captain.fpPrice !== undefined && captain.fpPrice < 50) {
        warnings.push({ code: 'CAPTAIN_LOW_FP_PRICE', message: `Captain ${captain.symbol} has a low FP price (${captain.fpPrice} FP).`, coinId: captainCoinId });
      }
    }
  }

  return { isValid: errors.length === 0, errors, warnings, totalFP };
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

export function isSquadComplete(selectedCoinIds: string[], captainCoinId: string | null, minSize = SQUAD_MIN_SIZE): boolean {
  if (selectedCoinIds.length < minSize) return false;
  if (!captainCoinId) return false;
  return selectedCoinIds.includes(captainCoinId);
}

export function getValidationSummary(result: ValidationResult): string {
  if (result.isValid) return `Squad valid: ${result.totalFP} / ${SQUAD_BUDGET_FP} FP`;
  return `Squad invalid: ${result.errors.map((e) => e.message).join('; ')}`;
}
