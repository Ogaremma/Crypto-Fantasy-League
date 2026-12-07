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

export function formatCompetitionStatus(status: string): string {
  return status.replaceAll('_', ' ');
}

export function isPublicCompetitionVisible(status: string, isPublished: boolean): boolean {
  return isPublished && status !== 'cancelled' && status !== 'paused';
}
