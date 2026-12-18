/**
 * Public competition visibility guards.
 *
 * QA competiions are identified only by durable, explicit markers:
 * - the new `is_test` column (after the pending migration is approved), or
 * - a known legacy QA record id, or
 * - the exact description written by the legacy QA script.
 *
 * Competition titles are deliberately NOT used: legitimate competitions may
 * contain similar words, so title matching would hide real events.
 */

export const LEGACY_QA_COMPETITION_IDS: ReadonlySet<string> = new Set([
  '20114ad8-e0f5-4365-b36f-fc4e9f936ad5',
]);

export const LEGACY_QA_COMPETITION_DESCRIPTION = 'qa live verification free-entry competition.';

export type CompetitionVisibilityRecord = {
  id?: unknown;
  name?: unknown;
  description?: unknown;
  is_test?: unknown;
};

export function isTestCompetition(competition: CompetitionVisibilityRecord | null | undefined): boolean {
  if (!competition) return false;

  if (competition.is_test === true) return true;

  if (
    typeof competition.id === 'string' &&
    LEGACY_QA_COMPETITION_IDS.has(competition.id)
  ) {
    return true;
  }

  return (
    typeof competition.description === 'string' &&
    competition.description.trim().toLowerCase() === LEGACY_QA_COMPETITION_DESCRIPTION
  );
}

export function isPublicCompetition(competition: CompetitionVisibilityRecord | null | undefined): boolean {
  return Boolean(competition) && !isTestCompetition(competition);
}

export function filterPublicCompetitions<T extends CompetitionVisibilityRecord>(
  competitions: readonly T[] | null | undefined
): T[] {
  return (competitions ?? []).filter((competition) => !isTestCompetition(competition));
}
