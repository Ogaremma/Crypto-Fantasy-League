import type { Coin, CoinCategory } from '@/types';

export const SQUAD_BUDGET_FP = 700;
export const SQUAD_SIZE = 5;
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
  category?: CoinCategory;
  coinId?: string;
}

export interface ValidationWarning {
  code: ValidationWarningCode;
  message: string;
  category?: CoinCategory;
  coinId?: string;
}

export type ValidationErrorCode =
  | 'MISSING_CATEGORY'
  | 'DUPLICATE_CATEGORY'
  | 'DUPLICATE_COIN'
  | 'BUDGET_EXCEEDED'
  | 'MISSING_FP_PRICE'
  | 'INVALID_CAPTAIN'
  | 'INVALID_SQUAD_SIZE'
  | 'COIN_NOT_ACTIVE'
  | 'COIN_NOT_FOUND';

export type ValidationWarningCode =
  | 'CLOSE_TO_BUDGET'
  | 'CAPTAIN_LOW_FP_PRICE';

export interface SquadValidationInput {
  selectedCoins: Map<CoinCategory, string>;
  captainCoinId: string | null;
  availableCoins: Coin[];
}

export function validateSquad(input: SquadValidationInput): ValidationResult {
  const { selectedCoins, captainCoinId, availableCoins } = input;
  const errors: ValidationError[] = [];
  const warnings: ValidationWarning[] = [];
  let totalFP = 0;

  const coinMap = new Map(availableCoins.map((c) => [c.id, c]));

  if (selectedCoins.size !== SQUAD_SIZE) {
    errors.push({
      code: 'INVALID_SQUAD_SIZE',
      message: `Squad must have exactly ${SQUAD_SIZE} coins (one per category), currently has ${selectedCoins.size}`,
    });
  }

  for (const category of CATEGORIES) {
    const coinId = selectedCoins.get(category);
    if (!coinId) {
      errors.push({
        code: 'MISSING_CATEGORY',
        message: `Missing required category: ${category}`,
        category,
      });
      continue;
    }

    const coin = coinMap.get(coinId);
    if (!coin) {
      errors.push({
        code: 'COIN_NOT_FOUND',
        message: `Coin with ID ${coinId} not found in catalogue`,
        category,
        coinId,
      });
      continue;
    }

    if (!coin.isActive) {
      errors.push({
        code: 'COIN_NOT_ACTIVE',
        message: `Coin ${coin.symbol} is not active for selection`,
        category,
        coinId,
      });
      continue;
    }

    if (coin.fpPrice === null || coin.fpPrice === undefined) {
      errors.push({
        code: 'MISSING_FP_PRICE',
        message: `Coin ${coin.symbol} does not have an approved FP price`,
        category,
        coinId,
      });
      continue;
    }

    totalFP += coin.fpPrice;
  }

  const selectedCoinIds = Array.from(selectedCoins.values());
  const uniqueCoinIds = new Set(selectedCoinIds);
  if (uniqueCoinIds.size !== selectedCoinIds.length) {
    const duplicates = selectedCoinIds.filter((id, index) => selectedCoinIds.indexOf(id) !== index);
    for (const dupId of duplicates) {
      const coin = coinMap.get(dupId);
      errors.push({
        code: 'DUPLICATE_COIN',
        message: `Coin ${coin?.symbol || dupId} selected in multiple categories`,
        coinId: dupId,
      });
    }
  }

  if (totalFP > SQUAD_BUDGET_FP) {
    errors.push({
      code: 'BUDGET_EXCEEDED',
      message: `Squad exceeds budget: ${totalFP} FP > ${SQUAD_BUDGET_FP} FP`,
    });
  } else if (totalFP > SQUAD_BUDGET_FP * 0.9) {
    warnings.push({
      code: 'CLOSE_TO_BUDGET',
      message: `Squad is close to budget limit: ${totalFP} / ${SQUAD_BUDGET_FP} FP`,
    });
  }

  if (captainCoinId) {
    const captainCoin = coinMap.get(captainCoinId);
    if (!captainCoin) {
      errors.push({
        code: 'INVALID_CAPTAIN',
        message: 'Selected captain coin not found in catalogue',
        coinId: captainCoinId,
      });
    } else if (!selectedCoinIds.includes(captainCoinId)) {
      errors.push({
        code: 'INVALID_CAPTAIN',
        message: 'Captain must be one of the selected squad coins',
        coinId: captainCoinId,
      });
    } else if (captainCoin.fpPrice !== null && captainCoin.fpPrice !== undefined && captainCoin.fpPrice < 100) {
      warnings.push({
        code: 'CAPTAIN_LOW_FP_PRICE',
        message: `Captain ${captainCoin.symbol} has low FP price (${captainCoin.fpPrice} FP)`,
        coinId: captainCoinId,
      });
    }
  } else if (selectedCoinIds.length > 0) {
    errors.push({
      code: 'INVALID_CAPTAIN',
      message: 'A captain must be selected',
    });
  }

  return {
    isValid: errors.length === 0,
    errors,
    warnings,
    totalFP,
  };
}

export function getAvailableCoinsByCategory(coins: Coin[], category: CoinCategory): Coin[] {
  return coins.filter((c) => c.category === category && c.isActive && c.fpPrice !== null && c.fpPrice !== undefined);
}

export function calculateSquadFP(selectedCoins: Map<CoinCategory, string>, availableCoins: Coin[]): number {
  const coinMap = new Map(availableCoins.map((c) => [c.id, c]));
  let total = 0;
  for (const coinId of selectedCoins.values()) {
    const coin = coinMap.get(coinId);
    if (coin && coin.fpPrice !== null && coin.fpPrice !== undefined) {
      total += coin.fpPrice;
    }
  }
  return total;
}

export function isSquadComplete(selectedCoins: Map<CoinCategory, string>, captainCoinId: string | null): boolean {
  if (selectedCoins.size !== SQUAD_SIZE) return false;
  if (!captainCoinId) return false;
  if (!Array.from(selectedCoins.values()).includes(captainCoinId)) return false;
  return true;
}

export function getValidationSummary(result: ValidationResult): string {
  if (result.isValid) {
    return `Squad valid: ${result.totalFP} / ${SQUAD_BUDGET_FP} FP`;
  }
  return `Squad invalid: ${result.errors.map((e) => e.message).join('; ')}`;
}