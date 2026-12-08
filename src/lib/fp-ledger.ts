import { STARTING_BUDGET_FP } from './fp-pricing';

/**
 * Auditable Fantasy Points (FP) ledger.
 *
 * FP is strictly separate from:
 * - Performance Points (competition leaderboard scores in `points_wallets` / `points_ledger`)
 * - USDC (payment / prize pool currency)
 */

export const FP_LEDGER_UNIT = 'FP' as const;

export type FpLedgerEntryType =
  | 'starting_grant'
  | 'earned'
  | 'lost'
  | 'admin_award'
  | 'spent'
  | 'refund'
  | 'adjustment';

export interface FpLedgerEntry {
  id: string;
  userId: string;
  unit: typeof FP_LEDGER_UNIT;
  entryType: FpLedgerEntryType;
  /** Signed integer FP delta (positive for credits/awards/grants, negative for spends/losses) */
  delta: number;
  balanceAfter: number;
  reason: string;
  idempotencyKey: string;
  actorId: string | null; // administrator ID for admin_award / adjustment, null for system
  competitionId?: string | null;
  createdAt: string; // ISO UTC timestamp
  metadata?: Record<string, unknown>;
}

export interface FpLedgerSummary {
  unit: typeof FP_LEDGER_UNIT;
  balance: number;
  startingGrant: number;
  earned: number;
  lost: number;
  awarded: number;
  spent: number;
  refunded: number;
  adjustments: number;
  entryCount: number;
}

export interface FpLedgerIntegrityResult {
  valid: boolean;
  errors: string[];
  computedBalance: number;
}

export class FpLedgerError extends Error {
  code: 'INVALID_AMOUNT' | 'INVALID_REASON' | 'INVALID_ACTOR' | 'DUPLICATE_IDEMPOTENCY_KEY' | 'NEGATIVE_BALANCE';
  constructor(code: FpLedgerError['code'], message: string) {
    super(message);
    this.code = code;
  }
}

export function createStartingFpGrantEntry(input: {
  id: string;
  userId: string;
  createdAt?: string;
}): FpLedgerEntry {
  return {
    id: input.id,
    userId: input.userId,
    unit: FP_LEDGER_UNIT,
    entryType: 'starting_grant',
    delta: STARTING_BUDGET_FP,
    balanceAfter: STARTING_BUDGET_FP,
    reason: 'Initial 700 FP starting budget grant',
    idempotencyKey: `fp_starting_grant:${input.userId}`,
    actorId: null,
    competitionId: null,
    createdAt: input.createdAt ?? new Date().toISOString(),
  };
}

export function appendFpLedgerEntry(
  existingEntries: readonly FpLedgerEntry[],
  next: {
    id: string;
    userId: string;
    entryType: FpLedgerEntryType;
    delta: number;
    reason: string;
    idempotencyKey: string;
    actorId?: string | null;
    competitionId?: string | null;
    createdAt?: string;
    metadata?: Record<string, unknown>;
    allowNegativeBalance?: boolean;
  }
): { entries: FpLedgerEntry[]; entry: FpLedgerEntry; replayed: boolean } {
  if (!Number.isInteger(next.delta) || next.delta === 0) {
    throw new FpLedgerError('INVALID_AMOUNT', 'FP ledger delta must be a non-zero integer.');
  }
  if (!next.reason || !next.reason.trim()) {
    throw new FpLedgerError('INVALID_REASON', 'FP ledger entry requires a non-empty reason.');
  }
  if (!next.idempotencyKey || !next.idempotencyKey.trim()) {
    throw new FpLedgerError('INVALID_REASON', 'FP ledger entry requires a non-empty idempotencyKey.');
  }
  if (next.entryType === 'admin_award') {
    if (next.delta <= 0) {
      throw new FpLedgerError('INVALID_AMOUNT', 'Admin FP award amount must be a positive integer.');
    }
    if (!next.actorId || !next.actorId.trim()) {
      throw new FpLedgerError('INVALID_ACTOR', 'Admin FP award must record an administrator ID.');
    }
  }
  if ((next.entryType === 'spent' || next.entryType === 'lost') && next.delta > 0) {
    throw new FpLedgerError('INVALID_AMOUNT', `${next.entryType} entries must have a negative delta.`);
  }
  if ((next.entryType === 'earned' || next.entryType === 'refund' || next.entryType === 'starting_grant') && next.delta < 0) {
    throw new FpLedgerError('INVALID_AMOUNT', `${next.entryType} entries must have a positive delta.`);
  }

  const existing = existingEntries.find((e) => e.idempotencyKey === next.idempotencyKey);
  if (existing) {
    return { entries: [...existingEntries], entry: existing, replayed: true };
  }

  const currentBalance =
    existingEntries.length > 0 ? existingEntries[existingEntries.length - 1].balanceAfter : 0;
  const balanceAfter = currentBalance + next.delta;

  if (!next.allowNegativeBalance && balanceAfter < 0) {
    throw new FpLedgerError(
      'NEGATIVE_BALANCE',
      `Insufficient FP balance (${currentBalance} FP available, attempted ${next.delta} FP).`
    );
  }

  const entry: FpLedgerEntry = {
    id: next.id,
    userId: next.userId,
    unit: FP_LEDGER_UNIT,
    entryType: next.entryType,
    delta: next.delta,
    balanceAfter,
    reason: next.reason.trim(),
    idempotencyKey: next.idempotencyKey.trim(),
    actorId: next.actorId ?? null,
    competitionId: next.competitionId ?? null,
    createdAt: next.createdAt ?? new Date().toISOString(),
    metadata: next.metadata,
  };

  return {
    entries: [...existingEntries, entry],
    entry,
    replayed: false,
  };
}

export function summarizeFpLedger(entries: readonly FpLedgerEntry[]): FpLedgerSummary {
  let startingGrant = 0;
  let earned = 0;
  let lost = 0;
  let awarded = 0;
  let spent = 0;
  let refunded = 0;
  let adjustments = 0;
  let balance = 0;

  for (const e of entries) {
    balance += e.delta;
    switch (e.entryType) {
      case 'starting_grant':
        startingGrant += e.delta;
        break;
      case 'earned':
        earned += e.delta;
        break;
      case 'lost':
        lost += Math.abs(e.delta);
        break;
      case 'admin_award':
        awarded += e.delta;
        break;
      case 'spent':
        spent += Math.abs(e.delta);
        break;
      case 'refund':
        refunded += e.delta;
        break;
      case 'adjustment':
        adjustments += e.delta;
        break;
    }
  }

  return {
    unit: FP_LEDGER_UNIT,
    balance,
    startingGrant,
    earned,
    lost,
    awarded,
    spent,
    refunded,
    adjustments,
    entryCount: entries.length,
  };
}

export function verifyFpLedgerIntegrity(entries: readonly FpLedgerEntry[]): FpLedgerIntegrityResult {
  const errors: string[] = [];
  const seenKeys = new Set<string>();
  let running = 0;

  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (e.unit !== FP_LEDGER_UNIT) {
      errors.push(`Entry ${i} (${e.id}) has invalid unit ${String(e.unit)}; expected ${FP_LEDGER_UNIT}.`);
    }
    if (!Number.isInteger(e.delta) || e.delta === 0) {
      errors.push(`Entry ${i} (${e.id}) has invalid delta ${e.delta}.`);
    }
    if (seenKeys.has(e.idempotencyKey)) {
      errors.push(`Duplicate idempotencyKey "${e.idempotencyKey}" at index ${i}.`);
    }
    seenKeys.add(e.idempotencyKey);

    if (e.entryType === 'admin_award' && (!e.actorId || !e.reason.trim() || !e.createdAt)) {
      errors.push(`Admin award entry ${e.id} is missing administrator ID, reason, or timestamp.`);
    }

    running += e.delta;
    if (e.balanceAfter !== running) {
      errors.push(
        `Balance mismatch at index ${i} (${e.id}): expected balanceAfter=${running}, got ${e.balanceAfter}.`
      );
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    computedBalance: running,
  };
}

export interface SquadBudgetEnforcementResult {
  isOverBudget: boolean;
  deficitFp: number;
  remainingFp: number;
  canPurchaseAdditional: boolean;
  canEnterNextCompetition: boolean;
  lockedEntryUnaffected: boolean;
  message: string | null;
}

/**
 * Enforces the FP budget rule:
 * - If a player's current squad exceeds their available FP budget, block additional purchases
 *   and require adjustments before the next competition entry.
 * - Never modify or invalidate an already locked competition entry.
 */
export function evaluateSquadBudgetEnforcement(input: {
  squadTotalFp: number;
  availableFp: number;
  isLockedEntry?: boolean;
}): SquadBudgetEnforcementResult {
  const isLocked = input.isLockedEntry === true;
  if (isLocked) {
    return {
      isOverBudget: false,
      deficitFp: 0,
      remainingFp: Math.max(0, input.availableFp - input.squadTotalFp),
      canPurchaseAdditional: false,
      canEnterNextCompetition: false,
      lockedEntryUnaffected: true,
      message: 'Locked competition entries are immutable and are never modified by subsequent budget changes.',
    };
  }

  const deficitFp = Math.max(0, input.squadTotalFp - input.availableFp);
  const isOverBudget = deficitFp > 0;
  const remainingFp = Math.max(0, input.availableFp - input.squadTotalFp);

  return {
    isOverBudget,
    deficitFp,
    remainingFp,
    canPurchaseAdditional: !isOverBudget && remainingFp > 0,
    canEnterNextCompetition: !isOverBudget,
    lockedEntryUnaffected: true,
    message: isOverBudget
      ? `Your current squad (${input.squadTotalFp} FP) exceeds your available budget (${input.availableFp} FP) by ${deficitFp} FP. Additional purchases are blocked; remove or replace characters before entering the next competition.`
      : null,
  };
}
