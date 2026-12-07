import { describe, expect, it } from '@jest/globals';

// Pure logic sanity for automation window decisions (no DB/provider calls).
function shouldLock(nowMs: number, regCloseIso: string, lockedAt: string | null) {
  const regClose = Date.parse(regCloseIso);
  return Number.isFinite(regClose) && nowMs >= regClose && !lockedAt;
}
function shouldCaptureOpening(nowMs: number, startIso: string) {
  const t = Date.parse(startIso); return Number.isFinite(t) && nowMs >= t;
}
function shouldCaptureClosing(nowMs: number, endIso: string) {
  const t = Date.parse(endIso); return Number.isFinite(t) && nowMs >= t;
}

describe('market automation timing', () => {
  it('locks only after registration closes and when not locked', () => {
    expect(shouldLock(Date.parse('2026-01-02T00:00:00Z'), '2026-01-01T00:00:00Z', null)).toBe(true);
    expect(shouldLock(Date.parse('2025-12-31T00:00:00Z'), '2026-01-01T00:00:00Z', null)).toBe(false);
    expect(shouldLock(Date.parse('2026-01-02T00:00:00Z'), '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')).toBe(false);
  });
  it('captures opening/closing only after boundaries (UTC)', () => {
    expect(shouldCaptureOpening(Date.parse('2026-01-01T00:00:00Z'), '2026-01-01T00:00:00Z')).toBe(true);
    expect(shouldCaptureClosing(Date.parse('2026-01-01T00:00:00Z'), '2026-01-01T00:01:00Z')).toBe(false);
  });
});
