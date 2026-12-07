import { calculatePercentageChange, roundPoints, scoreCoinPerformance, scoreSquad, ScoringError } from '../scoring';

describe('scoring', () => {
  it('calculates percentage change', () => {
    expect(calculatePercentageChange(100, 110)).toBe(10);
    expect(calculatePercentageChange(200, 190)).toBe(-5);
  });

  it('rejects zero/invalid prices', () => {
    expect(() => calculatePercentageChange(0, 100)).toThrow(ScoringError);
    expect(() => calculatePercentageChange(100, 0)).toThrow(ScoringError);
    expect(() => calculatePercentageChange(Number.NaN, 100)).toThrow(ScoringError);
  });

  it('applies captain 2x multiplier', () => {
    const base = {
      coinId: 'c1',
      start: { coinId: 'c1', priceUsd: 100, capturedAt: '2026-01-01T00:00:00Z', source: 'test', snapshotType: 'opening' as const },
      end: { coinId: 'c1', priceUsd: 110, capturedAt: '2026-01-02T00:00:00Z', source: 'test', snapshotType: 'closing' as const },
    };
    const normal = scoreCoinPerformance({ ...base, isCaptain: false });
    const captain = scoreCoinPerformance({ ...base, isCaptain: true });
    expect(normal.points).toBe(10);
    expect(captain.points).toBe(20);
    expect(captain.multiplier).toBe(2);
  });

  it('handles negative performance', () => {
    const r = scoreCoinPerformance({
      coinId: 'c1', isCaptain: false,
      start: { coinId: 'c1', priceUsd: 100, capturedAt: '2026-01-01T00:00:00Z', source: 'test', snapshotType: 'opening' },
      end: { coinId: 'c1', priceUsd: 97.5, capturedAt: '2026-01-02T00:00:00Z', source: 'test', snapshotType: 'closing' },
    });
    expect(r.pctChange).toBe(-2.5);
    expect(r.points).toBe(-2.5);
  });

  it('rounds deterministically', () => {
    expect(roundPoints(1.23456789)).toBe(1.234568);
    expect(roundPoints(-1.23456789)).toBe(-1.234568);
    expect(roundPoints(-0)).toBe(0);
  });

  it('scores a squad and sums points', () => {
    const result = scoreSquad({
      coins: [
        { coinId: 'a', isCaptain: true },
        { coinId: 'b', isCaptain: false },
      ],
      snapshots: [
        { coinId: 'a', priceUsd: 100, capturedAt: '2026-01-01T00:00:00Z', source: 'test', snapshotType: 'opening' },
        { coinId: 'a', priceUsd: 120, capturedAt: '2026-01-02T00:00:00Z', source: 'test', snapshotType: 'closing' },
        { coinId: 'b', priceUsd: 50, capturedAt: '2026-01-01T00:00:00Z', source: 'test', snapshotType: 'opening' },
        { coinId: 'b', priceUsd: 45, capturedAt: '2026-01-02T00:00:00Z', source: 'test', snapshotType: 'closing' },
      ],
    });
    expect(result.totalPoints).toBe(30);
    expect(result.breakdown).toHaveLength(2);
  });

  it('fails on missing snapshots', () => {
    expect(() => scoreSquad({
      coins: [{ coinId: 'a', isCaptain: false }],
      snapshots: [{ coinId: 'a', priceUsd: 100, capturedAt: '2026-01-01T00:00:00Z', source: 'test', snapshotType: 'opening' }],
    })).toThrow(/Missing opening\/closing snapshot/);
  });

  it('fails on invalid snapshot ordering', () => {
    expect(() => scoreCoinPerformance({
      coinId: 'c1', isCaptain: false,
      start: { coinId: 'c1', priceUsd: 100, capturedAt: '2026-01-02T00:00:00Z', source: 'test', snapshotType: 'opening' },
      end: { coinId: 'c1', priceUsd: 110, capturedAt: '2026-01-01T00:00:00Z', source: 'test', snapshotType: 'closing' },
    })).toThrow(/Closing snapshot must be after opening snapshot/);
  });
});
