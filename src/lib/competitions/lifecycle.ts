export const COMPETITION_STATUSES = [
  'upcoming',
  'registration_open',
  'registration_closed',
  'in_progress',
  'completed',
  'settled',
  'cancelled',
  'paused',
] as const;

export type CompetitionStatus = (typeof COMPETITION_STATUSES)[number];

const TRANSITIONS: Record<CompetitionStatus, readonly CompetitionStatus[]> = {
  upcoming: ['registration_open', 'cancelled', 'paused'],
  registration_open: ['registration_closed', 'cancelled', 'paused'],
  registration_closed: ['in_progress', 'cancelled', 'paused'],
  in_progress: ['completed', 'cancelled', 'paused'],
  completed: ['settled'],
  settled: [],
  cancelled: [],
  paused: ['upcoming', 'registration_open', 'registration_closed', 'in_progress', 'cancelled'],
};

export function canTransitionCompetitionStatus(from: CompetitionStatus, to: CompetitionStatus): boolean {
  if (from === to) return true;
  return TRANSITIONS[from].includes(to);
}

export function assertCompetitionTransition(from: CompetitionStatus, to: CompetitionStatus): void {
  if (!canTransitionCompetitionStatus(from, to)) {
    throw new Error(`Invalid competition status transition: ${from} -> ${to}`);
  }
}

export type CompetitionWindowInput = {
  registrationOpensAt: string | Date;
  registrationClosesAt: string | Date;
  competitionStartsAt: string | Date;
  competitionEndsAt: string | Date;
};

export function validateCompetitionWindows(input: CompetitionWindowInput): string[] {
  const regOpen = new Date(input.registrationOpensAt);
  const regClose = new Date(input.registrationClosesAt);
  const start = new Date(input.competitionStartsAt);
  const end = new Date(input.competitionEndsAt);
  const errors: string[] = [];
  const dates = [regOpen, regClose, start, end];
  if (dates.some((d) => Number.isNaN(d.getTime()))) {
    errors.push('Enter valid registration and competition dates.');
    return errors;
  }
  if (regOpen >= regClose) errors.push('Registration must open before it closes.');
  if (regClose > start) errors.push('Registration must close on or before the competition starts.');
  if (start >= end) errors.push('The competition must end after it starts.');
  return errors;
}

export const DEFAULT_COMPETITION_FREQUENCY = 'weekly' as const;
export const SUPPORTED_COMPETITION_FREQUENCIES = ['weekly', 'daily'] as const;
export type CompetitionFrequencyOption = (typeof SUPPORTED_COMPETITION_FREQUENCIES)[number];

export function formatCompetitionStatus(status: string): string {
  return status.replaceAll('_', ' ');
}

export function isPublicCompetitionVisible(status: string, isPublished: boolean): boolean {
  return isPublished && status !== 'cancelled' && status !== 'paused';
}

const LOCKED_COMPETITION_STATUSES = new Set<string>([
  'registration_closed',
  'in_progress',
  'completed',
  'settled',
]);

/**
 * Returns true once the competition has locked (registration closed, started, completed, or settled,
 * or once the competition start timestamp has been reached).
 */
export function isCompetitionLocked(
  status: string,
  competitionStartsAt?: string | Date | null,
  nowMs: number = Date.now()
): boolean {
  if (LOCKED_COMPETITION_STATUSES.has(status)) return true;
  if (competitionStartsAt) {
    const startMs =
      competitionStartsAt instanceof Date
        ? competitionStartsAt.getTime()
        : Date.parse(competitionStartsAt);
    if (Number.isFinite(startMs) && nowMs >= startMs) return true;
  }
  return false;
}

/**
 * Blind draft privacy rule:
 * - A participant may always view their own selection.
 * - Other participants' selections MUST NOT be visible before competition lock.
 */
export function canViewParticipantSelection(input: {
  competitionStatus: string;
  competitionStartsAt?: string | Date | null;
  viewerUserId: string | null;
  ownerUserId: string;
  nowMs?: number;
}): boolean {
  if (input.viewerUserId && input.viewerUserId === input.ownerUserId) {
    return true;
  }
  return isCompetitionLocked(input.competitionStatus, input.competitionStartsAt, input.nowMs);
}

export interface BlindDraftEntryLike {
  user_id: string;
  squad_id?: string | null;
  squad_name?: string | null;
  coins?: unknown[];
  captain_coin_id?: string | null;
}

/**
 * Redacts other participants' squad details before competition lock to enforce blind draft privacy.
 */
export function redactBlindDraftEntries<T extends BlindDraftEntryLike>(
  entries: readonly T[],
  context: {
    competitionStatus: string;
    competitionStartsAt?: string | Date | null;
    viewerUserId: string | null;
    nowMs?: number;
  }
): Array<T & { selectionHidden: boolean }> {
  return entries.map((entry) => {
    const visible = canViewParticipantSelection({
      competitionStatus: context.competitionStatus,
      competitionStartsAt: context.competitionStartsAt,
      viewerUserId: context.viewerUserId,
      ownerUserId: entry.user_id,
      nowMs: context.nowMs,
    });
    if (visible) {
      return { ...entry, selectionHidden: false };
    }
    return {
      ...entry,
      squad_id: null,
      squad_name: null,
      coins: undefined,
      captain_coin_id: null,
      selectionHidden: true,
    };
  });
}

export interface CompetitionAssetSnapshot {
  competitionId: string;
  lockedAt: string;
  pricingVersion: string;
  assets: ReadonlyArray<{
    coinId: string;
    providerAssetId: string;
    symbol: string;
    priceUsd: number;
    marketCapUsd: number;
    volume24hUsd: number;
    marketCapRank: number | null;
    fpPrice: number;
  }>;
}

/**
 * Creates a deeply frozen, immutable snapshot of eligible assets and market data at competition lock.
 */
export function createCompetitionAssetSnapshot(input: {
  competitionId: string;
  pricingVersion: string;
  lockedAt?: string;
  assets: Array<{
    coinId: string;
    providerAssetId: string;
    symbol: string;
    priceUsd: number;
    marketCapUsd: number;
    volume24hUsd: number;
    marketCapRank: number | null;
    fpPrice: number;
  }>;
}): Readonly<CompetitionAssetSnapshot> {
  const lockedAt = input.lockedAt ?? new Date().toISOString();
  const sorted = [...input.assets]
    .sort((a, b) => a.providerAssetId.localeCompare(b.providerAssetId))
    .map((a) => Object.freeze({ ...a }));
  return Object.freeze({
    competitionId: input.competitionId,
    lockedAt,
    pricingVersion: input.pricingVersion,
    assets: Object.freeze(sorted),
  });
}
