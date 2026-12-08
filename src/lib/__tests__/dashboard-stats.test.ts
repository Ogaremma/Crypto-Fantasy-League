import fs from 'fs';
import path from 'path';
import {
  computeDashboardMetrics,
  formatUsdcBaseUnits,
  type DashboardCompetitionInput,
  type DashboardEntryInput,
  type DashboardPayoutInput,
} from '../dashboard-stats';
import { formatUSDC, formatTimeRemaining } from '../formatters';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const NOW_MS = Date.parse('2026-12-08T12:00:00Z');

describe('Dashboard real data metrics (no demo/mock values)', () => {
  it('1. New user with no wallet, no competitions, and no winnings shows honest empty states', () => {
    const metrics = computeDashboardMetrics({
      authenticatedUserId: USER_A,
      wallet: null,
      entries: [],
      payouts: [],
      competitions: [],
      nowMs: NOW_MS,
    });

    expect(metrics.walletConnected).toBe(false);
    expect(metrics.usdcBalanceDisplay).toBe('Wallet not connected');
    expect(metrics.totalWinningsUsdcBaseUnits).toBe(0n);
    expect(metrics.totalWinningsDisplay).toBe('0 USDC');
    expect(metrics.competitionsEntered).toBe(0);
    expect(metrics.competitionsWon).toBe(0);
    expect(metrics.openCompetitions).toEqual([]);
    expect(metrics.liveCompetitions).toEqual([]);
    expect(metrics.featuredCompetitions).toEqual([]);
  });

  it('2. User with actual competition entries counts confirmed entries and completed/settled wins only', () => {
    const entries: DashboardEntryInput[] = [
      // Confirmed + completed + rank 1 => counts as entered AND won
      {
        id: 'e1',
        userId: USER_A,
        competitionId: 'c1',
        status: 'confirmed',
        finalRank: 1,
        competitionStatus: 'completed',
      },
      // Confirmed + settled + rank 2 => counts as entered, NOT won
      {
        id: 'e2',
        userId: USER_A,
        competitionId: 'c2',
        status: 'confirmed',
        finalRank: 2,
        competitionStatus: 'settled',
      },
      // Confirmed + in_progress + rank 1 => counts as entered, MUST NOT count as won (ongoing)
      {
        id: 'e3',
        userId: USER_A,
        competitionId: 'c3',
        status: 'confirmed',
        finalRank: 1,
        competitionStatus: 'in_progress',
      },
      // Failed entry => MUST NOT count as entered or won
      {
        id: 'e4',
        userId: USER_A,
        competitionId: 'c4',
        status: 'failed',
        finalRank: null,
        competitionStatus: 'registration_open',
      },
    ];

    const metrics = computeDashboardMetrics({
      authenticatedUserId: USER_A,
      wallet: {
        userId: USER_A,
        address: '0x1111111111111111111111111111111111111111',
        status: 'ready',
        verifiedOnChainUsdcBaseUnits: null,
      },
      entries,
      competitions: [],
      nowMs: NOW_MS,
    });

    expect(metrics.walletConnected).toBe(true);
    expect(metrics.usdcBalanceDisplay).toBe('Unavailable');
    expect(metrics.competitionsEntered).toBe(3);
    expect(metrics.competitionsWon).toBe(1);
  });

  it('3. Settled winnings vs unsettled/estimated rewards: only settled verified payouts count', () => {
    const payouts: DashboardPayoutInput[] = [
      // Settled + verified on-chain => counts (125.5 USDC)
      {
        id: 'p1',
        userId: USER_A,
        competitionId: 'c1',
        amountUsdcBaseUnits: 125_500_000n,
        competitionStatus: 'settled',
        isSettled: true,
        verifiedOnChain: true,
      },
      // Completed but not settled => MUST NOT count
      {
        id: 'p2',
        userId: USER_A,
        competitionId: 'c2',
        amountUsdcBaseUnits: 500_000_000n,
        competitionStatus: 'completed',
        isSettled: false,
        verifiedOnChain: false,
      },
      // Marked settled in DB but NOT verified on-chain => MUST NOT count
      {
        id: 'p3',
        userId: USER_A,
        competitionId: 'c3',
        amountUsdcBaseUnits: 999_000_000n,
        competitionStatus: 'settled',
        isSettled: true,
        verifiedOnChain: false,
      },
    ];

    const metrics = computeDashboardMetrics({
      authenticatedUserId: USER_A,
      wallet: null,
      entries: [],
      payouts,
      competitions: [],
      nowMs: NOW_MS,
    });

    expect(metrics.totalWinningsUsdcBaseUnits).toBe(125_500_000n);
    expect(metrics.totalWinningsDisplay).toBe('125.5 USDC');
    expect(formatUsdcBaseUnits(0n)).toBe('0 USDC');
  });

  it('4. Open and live competition filtering respects registration windows and publication state', () => {
    const competitions: DashboardCompetitionInput[] = [
      // Valid open competition (inside registration window)
      {
        id: 'open-valid',
        name: 'Weekly League #1',
        frequency: 'weekly',
        status: 'registration_open',
        entryFee: '0',
        maxParticipants: 100,
        currentParticipants: 12,
        registrationOpensAt: '2026-12-07T00:00:00Z',
        registrationClosesAt: '2026-12-09T00:00:00Z',
        competitionStartsAt: '2026-12-09T01:00:00Z',
        competitionEndsAt: '2026-12-16T01:00:00Z',
        isPublished: true,
      },
      // Expired registration_open (registrationClosesAt in the past) => MUST NOT count as open
      {
        id: 'open-expired',
        name: 'Expired Open',
        frequency: 'weekly',
        status: 'registration_open',
        entryFee: '0',
        maxParticipants: 100,
        currentParticipants: 5,
        registrationOpensAt: '2026-12-01T00:00:00Z',
        registrationClosesAt: '2026-12-08T11:00:00Z',
        competitionStartsAt: '2026-12-08T12:00:00Z',
        competitionEndsAt: '2026-12-15T12:00:00Z',
        isPublished: true,
      },
      // Valid live competition
      {
        id: 'live-1',
        name: 'Weekly League Live',
        frequency: 'weekly',
        status: 'in_progress',
        entryFee: '0',
        maxParticipants: 100,
        currentParticipants: 42,
        registrationOpensAt: '2026-12-01T00:00:00Z',
        registrationClosesAt: '2026-12-07T00:00:00Z',
        competitionStartsAt: '2026-12-07T01:00:00Z',
        competitionEndsAt: '2026-12-14T01:00:00Z',
        isPublished: true,
      },
      // Unpublished / cancelled => MUST NOT appear
      {
        id: 'unpub-1',
        name: 'Hidden Draft',
        frequency: 'weekly',
        status: 'registration_open',
        entryFee: '0',
        maxParticipants: 100,
        currentParticipants: 0,
        registrationOpensAt: '2026-12-07T00:00:00Z',
        registrationClosesAt: '2026-12-09T00:00:00Z',
        competitionStartsAt: '2026-12-09T01:00:00Z',
        competitionEndsAt: '2026-12-16T01:00:00Z',
        isPublished: false,
      },
    ];

    const metrics = computeDashboardMetrics({
      authenticatedUserId: USER_A,
      wallet: null,
      entries: [],
      competitions,
      nowMs: NOW_MS,
    });

    expect(metrics.openCompetitions.map((c) => c.id)).toEqual(['open-valid']);
    expect(metrics.liveCompetitions.map((c) => c.id)).toEqual(['live-1']);
    expect(metrics.featuredCompetitions.map((c) => c.id)).toEqual(['open-valid', 'live-1']);
  });

  it('5. Cross-user privacy isolation: user B wallet, entries, and payouts are excluded from user A dashboard', () => {
    const metrics = computeDashboardMetrics({
      authenticatedUserId: USER_A,
      wallet: {
        userId: USER_B,
        address: '0x2222222222222222222222222222222222222222',
        status: 'ready',
        verifiedOnChainUsdcBaseUnits: 5_000_000_000n,
      },
      entries: [
        {
          id: 'e-b1',
          userId: USER_B,
          competitionId: 'c1',
          status: 'confirmed',
          finalRank: 1,
          competitionStatus: 'settled',
        },
      ],
      payouts: [
        {
          id: 'p-b1',
          userId: USER_B,
          competitionId: 'c1',
          amountUsdcBaseUnits: 900_000_000n,
          competitionStatus: 'settled',
          isSettled: true,
          verifiedOnChain: true,
        },
      ],
      competitions: [],
      nowMs: NOW_MS,
    });

    expect(metrics.walletConnected).toBe(false);
    expect(metrics.usdcBalanceDisplay).toBe('Wallet not connected');
    expect(metrics.competitionsEntered).toBe(0);
    expect(metrics.competitionsWon).toBe(0);
    expect(metrics.totalWinningsUsdcBaseUnits).toBe(0n);
  });

  it('6. No production route under src/app imports demo-fixtures or renders hardcoded demo competitions', () => {
    const appDir = path.join(process.cwd(), 'src/app');
    const walk = (dir: string): string[] => {
      const out: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walk(full));
        else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
      }
      return out;
    };

    for (const file of walk(appDir)) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content).not.toContain('@/lib/demo-fixtures');
      expect(content).not.toContain('DEMO_USER');
      expect(content).not.toContain('DEMO_COMPETITIONS');
      expect(content).not.toContain('DEMO_COINS');
      expect(content).not.toContain('Daily Sprint #142');
    }

    expect(formatUSDC(10_500_000n)).toBe('10.5');
    expect(formatUSDC(0n)).toBe('0');
    expect(formatTimeRemaining(new Date(Date.now() - 1000))).toBe('Ended');
  });
});
