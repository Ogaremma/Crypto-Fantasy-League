import { describe, expect, it } from '@jest/globals';
import { ensureTimestampAfter } from '../scoring';

describe('ensureTimestampAfter', () => {
  it('keeps the observed timestamp when it is already after the prior one', () => {
    expect(ensureTimestampAfter(2_000, 1_000)).toBe(2_000);
  });

  it('nudges the timestamp forward when captured in the same millisecond', () => {
    expect(ensureTimestampAfter(1_000, 1_000)).toBe(2_000);
  });

  it('nudges the timestamp forward when clock skew puts it before the prior one', () => {
    expect(ensureTimestampAfter(500, 1_000)).toBe(2_000);
  });

  it('returns the observed timestamp when no prior snapshot exists', () => {
    expect(ensureTimestampAfter(1_000, null)).toBe(1_000);
    expect(ensureTimestampAfter(1_000, undefined)).toBe(1_000);
    expect(ensureTimestampAfter(1_000, Number.NaN)).toBe(1_000);
  });

  it('honors a custom minimum delta', () => {
    expect(ensureTimestampAfter(1_000, 1_000, 5_000)).toBe(6_000);
  });
});
