import { describe, expect, it } from '@jest/globals';
import {
  assertCompetitionTransition,
  canTransitionCompetitionStatus,
  isPublicCompetitionVisible,
  validateCompetitionWindows,
} from '../competitions/lifecycle';

describe('competition lifecycle', () => {
  it('allows valid forward transitions', () => {
    expect(canTransitionCompetitionStatus('upcoming', 'registration_open')).toBe(true);
    expect(canTransitionCompetitionStatus('registration_open', 'registration_closed')).toBe(true);
    expect(canTransitionCompetitionStatus('registration_closed', 'in_progress')).toBe(true);
    expect(canTransitionCompetitionStatus('in_progress', 'completed')).toBe(true);
    expect(canTransitionCompetitionStatus('completed', 'settled')).toBe(true);
  });

  it('allows pause/resume transitions', () => {
    expect(canTransitionCompetitionStatus('registration_open', 'paused')).toBe(true);
    expect(canTransitionCompetitionStatus('paused', 'registration_open')).toBe(true);
    expect(canTransitionCompetitionStatus('paused', 'cancelled')).toBe(true);
  });

  it('rejects invalid transitions', () => {
    expect(canTransitionCompetitionStatus('upcoming', 'completed')).toBe(false);
    expect(canTransitionCompetitionStatus('completed', 'in_progress')).toBe(false);
    expect(canTransitionCompetitionStatus('settled', 'cancelled')).toBe(false);
    expect(() => assertCompetitionTransition('cancelled', 'upcoming')).toThrow(/Invalid competition status transition/);
  });

  it('validates competition windows', () => {
    expect(
      validateCompetitionWindows({
        registrationOpensAt: '2026-01-01T00:00:00Z',
        registrationClosesAt: '2026-01-02T00:00:00Z',
        competitionStartsAt: '2026-01-02T00:00:00Z',
        competitionEndsAt: '2026-01-03T00:00:00Z',
      })
    ).toEqual([]);
    expect(
      validateCompetitionWindows({
        registrationOpensAt: '2026-01-02T00:00:00Z',
        registrationClosesAt: '2026-01-01T00:00:00Z',
        competitionStartsAt: '2026-01-02T00:00:00Z',
        competitionEndsAt: '2026-01-03T00:00:00Z',
      })
    ).toContain('Registration must open before it closes.');
  });

  it('only exposes published non-paused/non-cancelled competitions publicly', () => {
    expect(isPublicCompetitionVisible('registration_open', true)).toBe(true);
    expect(isPublicCompetitionVisible('registration_open', false)).toBe(false);
    expect(isPublicCompetitionVisible('paused', true)).toBe(false);
    expect(isPublicCompetitionVisible('cancelled', true)).toBe(false);
  });
});
