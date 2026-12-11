import {
  AUTOMATED_SCREENING_DISCLAIMER,
  deduplicateMarketAssets,
  isWrappedOrDerivativeAsset,
  screenCryptoAsset,
} from '../asset-screening';
import { calculateFpPrice, DEFAULT_FP_PRICING_CONFIG, STARTING_BUDGET_FP } from '../fp-pricing';
import {
  appendFpLedgerEntry,
  createStartingFpGrantEntry,
  evaluateSquadBudgetEnforcement,
  FP_LEDGER_UNIT,
  FpLedgerError,
  summarizeFpLedger,
  verifyFpLedgerIntegrity,
} from '../fp-ledger';
import { validateSquad, SQUAD_BUDGET_FP } from '../squad-validation';
import { scoreCoinPerformance, scoreSquad, ScoringError } from '../scoring';
import {
  canViewParticipantSelection,
  createCompetitionAssetSnapshot,
  DEFAULT_COMPETITION_FREQUENCY,
  isCompetitionLocked,
  redactBlindDraftEntries,
} from '../competitions/lifecycle';
import {
  calculatePrizePoolAccounting,
  calculateTieAwarePayouts,
  PrizePoolError,
} from '../prize-pool';
import {
  authorizeFpReward,
  authorizeRoleChange,
  authorizeUserStatusChange,
} from '../admin-auth';
import { runScoringBacktestSuite } from '../scoring-backtest';
import type { Coin } from '@/types';

const UUID_SUPER = '899067cc-69f8-4ab8-9918-6cb2ba001e70'; // Founding Super Admin
const UUID_ADMIN = '22222222-2222-4222-8222-222222222222';
const UUID_USER1 = '33333333-3333-4333-8333-333333333333';
const UUID_USER2 = '44444444-4444-4444-8444-444444444444';

describe('1. Market-cap salary calculation', () => {
  it('calibrates Bitcoin around 200-250 FP and is strictly monotonic in market cap', () => {
    const caps = [
      10_000_000,
      50_000_000,
      250_000_000,
      1_000_000_000,
      10_000_000_000,
      100_000_000_000,
      350_000_000_000,
      1_000_000_000_000,
      1_800_000_000_000,
      2_500_000_000_000,
    ];
    let prev = 0;
    for (const cap of caps) {
      const res = calculateFpPrice({ assetId: `coin-${cap}`, marketCapUsd: cap });
      expect(res.fpPrice).toBeGreaterThanOrEqual(prev);
      expect(res.fpPrice).toBeGreaterThanOrEqual(DEFAULT_FP_PRICING_CONFIG.minFp);
      expect(res.fpPrice).toBeLessThanOrEqual(DEFAULT_FP_PRICING_CONFIG.maxFp);
      prev = res.fpPrice;
    }

    const btc = calculateFpPrice({ assetId: 'bitcoin', marketCapUsd: 1_800_000_000_000 });
    expect(btc.fpPrice).toBeGreaterThanOrEqual(200);
    expect(btc.fpPrice).toBeLessThanOrEqual(250);
  });

  it('depends on market cap rather than token unit price', () => {
    // Same market cap => identical salary regardless of token unit price
    const a = calculateFpPrice({ assetId: 'high-unit-price', marketCapUsd: 5_000_000_000 });
    const b = calculateFpPrice({ assetId: 'low-unit-price', marketCapUsd: 5_000_000_000 });
    expect(a.fpPrice).toBe(b.fpPrice);
  });
});

describe('2. 700 FP budget enforcement & over-budget handling', () => {
  it('uses a fixed 500-point team budget (legacy market-cap pricing keeps its 700 calibration)', () => {
    expect(STARTING_BUDGET_FP).toBe(700);
    expect(SQUAD_BUDGET_FP).toBe(500);
  });

  it('blocks additional purchases and next competition entry when unlocked squad exceeds available FP', () => {
    const status = evaluateSquadBudgetEnforcement({
      squadTotalFp: 740,
      availableFp: 700,
      isLockedEntry: false,
    });
    expect(status.isOverBudget).toBe(true);
    expect(status.deficitFp).toBe(40);
    expect(status.canPurchaseAdditional).toBe(false);
    expect(status.canEnterNextCompetition).toBe(false);
    expect(status.lockedEntryUnaffected).toBe(true);
  });

  it('never modifies or invalidates an already locked competition entry', () => {
    const status = evaluateSquadBudgetEnforcement({
      squadTotalFp: 740,
      availableFp: 600,
      isLockedEntry: true,
    });
    expect(status.isOverBudget).toBe(false);
    expect(status.lockedEntryUnaffected).toBe(true);
    expect(status.canPurchaseAdditional).toBe(false);
  });
});

describe('3. FP ledger integrity (separate from performance points & USDC)', () => {
  it('tracks starting grant, earned, lost, awarded, and spent FP with verifiable running balance', () => {
    const start = createStartingFpGrantEntry({
      id: 'e1',
      userId: UUID_USER1,
      createdAt: '2026-12-01T00:00:00Z',
    });
    let entries = [start];

    ({ entries } = appendFpLedgerEntry(entries, {
      id: 'e2',
      userId: UUID_USER1,
      entryType: 'admin_award',
      delta: 150,
      reason: 'Community tournament bonus',
      idempotencyKey: 'award:1',
      actorId: UUID_ADMIN,
      createdAt: '2026-12-02T00:00:00Z',
    }));

    ({ entries } = appendFpLedgerEntry(entries, {
      id: 'e3',
      userId: UUID_USER1,
      entryType: 'spent',
      delta: -250,
      reason: 'Drafted BTC character',
      idempotencyKey: 'spend:1',
      createdAt: '2026-12-03T00:00:00Z',
    }));

    ({ entries } = appendFpLedgerEntry(entries, {
      id: 'e4',
      userId: UUID_USER1,
      entryType: 'earned',
      delta: 50,
      reason: 'Weekly milestone reward',
      idempotencyKey: 'earn:1',
      createdAt: '2026-12-04T00:00:00Z',
    }));

    ({ entries } = appendFpLedgerEntry(entries, {
      id: 'e5',
      userId: UUID_USER1,
      entryType: 'lost',
      delta: -25,
      reason: 'Penalty adjustment',
      idempotencyKey: 'loss:1',
      createdAt: '2026-12-05T00:00:00Z',
    }));

    // Idempotent replay does not double-apply
    const replay = appendFpLedgerEntry(entries, {
      id: 'e6-dup',
      userId: UUID_USER1,
      entryType: 'admin_award',
      delta: 150,
      reason: 'Community tournament bonus',
      idempotencyKey: 'award:1',
      actorId: UUID_ADMIN,
    });
    expect(replay.replayed).toBe(true);
    expect(replay.entries).toHaveLength(5);

    const summary = summarizeFpLedger(entries);
    expect(summary.unit).toBe(FP_LEDGER_UNIT);
    expect(summary.startingGrant).toBe(700);
    expect(summary.awarded).toBe(150);
    expect(summary.spent).toBe(250);
    expect(summary.earned).toBe(50);
    expect(summary.lost).toBe(25);
    expect(summary.balance).toBe(625);

    const integrity = verifyFpLedgerIntegrity(entries);
    expect(integrity.valid).toBe(true);
    expect(integrity.computedBalance).toBe(625);
  });

  it('rejects negative balance and admin awards without administrator ID', () => {
    const start = createStartingFpGrantEntry({ id: 'e1', userId: UUID_USER1 });
    expect(() =>
      appendFpLedgerEntry([start], {
        id: 'e2',
        userId: UUID_USER1,
        entryType: 'spent',
        delta: -701,
        reason: 'Overspend',
        idempotencyKey: 'spend:over',
      })
    ).toThrow(FpLedgerError);

    expect(() =>
      appendFpLedgerEntry([start], {
        id: 'e3',
        userId: UUID_USER1,
        entryType: 'admin_award',
        delta: 100,
        reason: 'Missing actor',
        idempotencyKey: 'award:no-actor',
        actorId: null,
      })
    ).toThrow(FpLedgerError);
  });
});

describe('4, 5, 6, 7. Five-tier teams, captain, legacy substitutes, and locked squad immutability', () => {
  const sampleCoins: Coin[] = Array.from({ length: 25 }, (_, i) => ({
    id: `c${i + 1}`,
    symbol: `TKN${i + 1}`,
    name: `Token ${i + 1}`,
    category: 'L1',
    coingeckoId: `token-${i + 1}`,
    fpPrice: i === 0 ? 240 : 20,
    isActive: true,
  }));

  const tieredCoins: Coin[] = ([1, 2, 3, 4, 5] as const).map((tier) => ({
    id: `tier${tier}`,
    symbol: `T${tier}`,
    name: `Tier ${tier} coin`,
    category: 'L1',
    coingeckoId: `tier-${tier}`,
    fpPrice: 100,
    isActive: true,
    tier,
  }));

  it('requires exactly five coins with one from each tier', () => {
    const ok = validateSquad({
      selectedCoinIds: tieredCoins.map((c) => c.id),
      captainCoinId: 'tier1',
      availableCoins: tieredCoins,
    });
    expect(ok.isValid).toBe(true);
    expect(ok.totalFP).toBe(500);

    const four = validateSquad({ selectedCoinIds: ['tier1', 'tier2', 'tier3', 'tier4'], captainCoinId: 'tier1', availableCoins: tieredCoins });
    expect(four.isValid).toBe(false);
    expect(four.missingTiers).toEqual([5]);

    // Coins without a tier (the old flexible catalogue) can no longer be picked.
    const untiered = validateSquad({ selectedCoinIds: ['c1', 'c2', 'c3', 'c4', 'c5'], captainCoinId: 'c1', availableCoins: sampleCoins });
    expect(untiered.isValid).toBe(false);
    expect(untiered.errors.some((e) => e.code === 'COIN_NOT_TIERED')).toBe(true);
  });

  it('requires the captain to be one of the five coins', () => {
    const outside = validateSquad({
      selectedCoinIds: tieredCoins.map((c) => c.id),
      captainCoinId: 'c1',
      availableCoins: [...tieredCoins, ...sampleCoins],
    });
    expect(outside.isValid).toBe(false);
    expect(outside.errors.some((e) => e.code === 'INVALID_CAPTAIN')).toBe(true);
  });

  it('scores only starting characters (2x captain) while substitutes score 0 as reserves', () => {
    const result = scoreSquad({
      coins: [
        { coinId: 'c1', symbol: 'BTC', isCaptain: true, role: 'starter' },
        { coinId: 'c2', symbol: 'ETH', isCaptain: false, role: 'starter' },
        { coinId: 'c3', symbol: 'SOL', isCaptain: false, role: 'substitute' },
      ],
      snapshots: [
        { coinId: 'c1', priceUsd: 100, capturedAt: '2026-12-01T00:00:00Z', source: 'test', snapshotType: 'opening' },
        { coinId: 'c1', priceUsd: 110, capturedAt: '2026-12-08T00:00:00Z', source: 'test', snapshotType: 'closing' },
        { coinId: 'c2', priceUsd: 100, capturedAt: '2026-12-01T00:00:00Z', source: 'test', snapshotType: 'opening' },
        { coinId: 'c2', priceUsd: 105, capturedAt: '2026-12-08T00:00:00Z', source: 'test', snapshotType: 'closing' },
        { coinId: 'c3', priceUsd: 100, capturedAt: '2026-12-01T00:00:00Z', source: 'test', snapshotType: 'opening' },
        { coinId: 'c3', priceUsd: 200, capturedAt: '2026-12-08T00:00:00Z', source: 'test', snapshotType: 'closing' },
      ],
    });
    // c1: +10% * 2 = 20, c2: +5% * 1 = 5, c3 (substitute): +100% * 0 = 0
    expect(result.totalPoints).toBe(25);
    const subRow = result.breakdown.find((b) => b.coinId === 'c3');
    expect(subRow?.role).toBe('substitute');
    expect(subRow?.multiplier).toBe(0);
    expect(subRow?.points).toBe(0);
  });

  it('rejects scoring if a substitute is marked as captain', () => {
    expect(() =>
      scoreCoinPerformance({
        coinId: 'c1',
        isCaptain: true,
        role: 'substitute',
        start: { coinId: 'c1', priceUsd: 100, capturedAt: '2026-12-01T00:00:00Z', source: 'test', snapshotType: 'opening' },
        end: { coinId: 'c1', priceUsd: 110, capturedAt: '2026-12-08T00:00:00Z', source: 'test', snapshotType: 'closing' },
      })
    ).toThrow(ScoringError);
  });

  it('rejects mutations on locked competition squads', () => {
    const locked = validateSquad({
      selectedCoinIds: ['c1', 'c2'],
      captainCoinId: 'c1',
      availableCoins: sampleCoins,
      isLocked: true,
    });
    expect(locked.isValid).toBe(false);
    expect(locked.errors.some((e) => e.code === 'SQUAD_LOCKED')).toBe(true);
  });
});

describe('8 & 9. Blind draft privacy & immutable competition snapshots', () => {
  it('defaults to weekly competitions as MVP priority', () => {
    expect(DEFAULT_COMPETITION_FREQUENCY).toBe('weekly');
  });

  it('hides other participants selections before competition lock and reveals after lock', () => {
    const futureStart = '2026-12-15T00:00:00Z';
    const beforeLockNow = Date.parse('2026-12-10T00:00:00Z');
    const afterLockNow = Date.parse('2026-12-15T00:00:01Z');

    expect(isCompetitionLocked('registration_open', futureStart, beforeLockNow)).toBe(false);
    expect(isCompetitionLocked('registration_open', futureStart, afterLockNow)).toBe(true);
    expect(isCompetitionLocked('in_progress', futureStart, beforeLockNow)).toBe(true);

    // Before lock: viewer can see own selection, NOT other user's
    expect(
      canViewParticipantSelection({
        competitionStatus: 'registration_open',
        competitionStartsAt: futureStart,
        viewerUserId: UUID_USER1,
        ownerUserId: UUID_USER1,
        nowMs: beforeLockNow,
      })
    ).toBe(true);

    expect(
      canViewParticipantSelection({
        competitionStatus: 'registration_open',
        competitionStartsAt: futureStart,
        viewerUserId: UUID_USER1,
        ownerUserId: UUID_USER2,
        nowMs: beforeLockNow,
      })
    ).toBe(false);

    const redacted = redactBlindDraftEntries(
      [
        { user_id: UUID_USER1, squad_id: 'sq1', squad_name: 'My Alpha' },
        { user_id: UUID_USER2, squad_id: 'sq2', squad_name: 'Opponent Secret' },
      ],
      {
        competitionStatus: 'registration_open',
        competitionStartsAt: futureStart,
        viewerUserId: UUID_USER1,
        nowMs: beforeLockNow,
      }
    );
    expect(redacted[0].selectionHidden).toBe(false);
    expect(redacted[0].squad_name).toBe('My Alpha');
    expect(redacted[1].selectionHidden).toBe(true);
    expect(redacted[1].squad_id).toBeNull();
    expect(redacted[1].squad_name).toBeNull();
  });

  it('creates deeply frozen immutable competition asset snapshots at lock', () => {
    const snap = createCompetitionAssetSnapshot({
      competitionId: 'comp-1',
      pricingVersion: 'mcap_log_v2',
      lockedAt: '2026-12-08T00:00:00Z',
      assets: [
        {
          coinId: 'c2',
          providerAssetId: 'ethereum',
          symbol: 'ETH',
          priceUsd: 3500,
          marketCapUsd: 420_000_000_000,
          volume24hUsd: 18_000_000_000,
          marketCapRank: 2,
          fpPrice: 215,
        },
        {
          coinId: 'c1',
          providerAssetId: 'bitcoin',
          symbol: 'BTC',
          priceUsd: 95000,
          marketCapUsd: 1_850_000_000_000,
          volume24hUsd: 42_000_000_000,
          marketCapRank: 1,
          fpPrice: 244,
        },
      ],
    });
    expect(Object.isFrozen(snap)).toBe(true);
    expect(Object.isFrozen(snap.assets)).toBe(true);
    expect(Object.isFrozen(snap.assets[0])).toBe(true);
    // Sorted deterministically by providerAssetId
    expect(snap.assets[0].providerAssetId).toBe('bitcoin');
    expect(snap.assets[1].providerAssetId).toBe('ethereum');
  });
});

describe('10 & 12. Tie payout calculations & prize-pool accounting', () => {
  it('splits combined allocations equally for tied positions', () => {
    // 1st = 100 USDC, 2nd = 60 USDC, 3rd = 40 USDC
    const allocations = [100_000_000n, 60_000_000n, 40_000_000n];

    // Two players tie for 1st => share (100 + 60) / 2 = 80 USDC each; 3rd gets 40 USDC
    const res1 = calculateTieAwarePayouts(
      [
        { userId: 'u1', score: 50 },
        { userId: 'u2', score: 50 },
        { userId: 'u3', score: 30 },
        { userId: 'u4', score: 10 },
      ],
      allocations
    );
    expect(res1.payouts[0].rank).toBe(1);
    expect(res1.payouts[0].payoutUsdcBaseUnits).toBe(80_000_000n);
    expect(res1.payouts[1].rank).toBe(1);
    expect(res1.payouts[1].payoutUsdcBaseUnits).toBe(80_000_000n);
    expect(res1.payouts[2].rank).toBe(3);
    expect(res1.payouts[2].payoutUsdcBaseUnits).toBe(40_000_000n);
    expect(res1.payouts[3].payoutUsdcBaseUnits).toBe(0n);
    expect(res1.totalDistributed).toBe(200_000_000n);

    // Three players tie for 2nd (positions 2, 3, 4 => 60 + 40 + 0 = 100 / 3 = 33.333333 USDC each, 1 base unit dust)
    const res2 = calculateTieAwarePayouts(
      [
        { userId: 'u1', score: 90 },
        { userId: 'u2', score: 40 },
        { userId: 'u3', score: 40 },
        { userId: 'u4', score: 40 },
      ],
      allocations
    );
    expect(res2.payouts[0].payoutUsdcBaseUnits).toBe(100_000_000n);
    expect(res2.payouts[1].payoutUsdcBaseUnits).toBe(33_333_333n);
    expect(res2.payouts[2].payoutUsdcBaseUnits).toBe(33_333_333n);
    expect(res2.payouts[3].payoutUsdcBaseUnits).toBe(33_333_333n);
    expect(res2.totalDistributed + res2.undistributedDust).toBe(200_000_000n);
  });

  it('applies 5% fee ONLY to participant entry pool, never to deposits or admin prize contributions', () => {
    const accounting = calculatePrizePoolAccounting({
      acceptedParticipantCount: 10,
      entryFeeUsdcBaseUnits: 10_000_000n, // 10 USDC
      adminContributions: [
        {
          amountUsdcBaseUnits: 500_000_000n, // 500 USDC verified on-chain
          adminWalletAddress: '0x1111111111111111111111111111111111111111',
          txHash: `0x${'a'.repeat(64)}`,
          chainId: 84532,
          verificationStatus: 'verified_onchain',
        },
        {
          amountUsdcBaseUnits: 999_000_000n, // Simulated funding MUST NOT count as real on-chain funding
          adminWalletAddress: '0x2222222222222222222222222222222222222222',
          txHash: null,
          chainId: 84532,
          verificationStatus: 'simulated_test_only',
        },
      ],
    });

    expect(accounting.participantEntryPool).toBe(100_000_000n);
    expect(accounting.platformFee).toBe(5_000_000n); // 5% of 100 USDC ONLY
    expect(accounting.netParticipantPool).toBe(95_000_000n);
    expect(accounting.verifiedAdminContributionPool).toBe(500_000_000n);
    expect(accounting.unverifiedSimulatedContributionPool).toBe(999_000_000n);
    // Total real distributable pool = 95 + 500 = 595 USDC (simulated 999 excluded!)
    expect(accounting.totalDistributablePrizePool).toBe(595_000_000n);
    expect(accounting.depositFeeBps).toBe(0n);
    expect(accounting.adminContributionFeeBps).toBe(0n);
  });

  it('rejects claiming verified_onchain without a valid transaction hash', () => {
    expect(() =>
      calculatePrizePoolAccounting({
        acceptedParticipantCount: 0,
        entryFeeUsdcBaseUnits: 0n,
        adminContributions: [
          {
            amountUsdcBaseUnits: 100_000_000n,
            adminWalletAddress: '0x1111111111111111111111111111111111111111',
            txHash: null,
            chainId: 84532,
            verificationStatus: 'verified_onchain',
          },
        ],
      })
    ).toThrow(PrizePoolError);
  });
});

describe('11. Admin authorization', () => {
  it('separates super_admin from ordinary admin and prevents self-granting', () => {
    // Ordinary admin cannot grant admin access
    expect(
      authorizeRoleChange({
        actorId: UUID_ADMIN,
        actorRole: 'admin',
        targetUserId: UUID_USER1,
        currentTargetRole: 'user',
        nextRole: 'admin',
        remainingSuperAdmins: 1,
      }).allowed
    ).toBe(false);

    // User cannot grant themselves admin
    expect(
      authorizeRoleChange({
        actorId: UUID_USER1,
        actorRole: 'user',
        targetUserId: UUID_USER1,
        currentTargetRole: 'user',
        nextRole: 'admin',
        remainingSuperAdmins: 1,
      }).allowed
    ).toBe(false);

    // Super-admin cannot change own role
    expect(
      authorizeRoleChange({
        actorId: UUID_SUPER,
        actorRole: 'super_admin',
        targetUserId: UUID_SUPER,
        currentTargetRole: 'super_admin',
        nextRole: 'admin',
        remainingSuperAdmins: 2,
      }).allowed
    ).toBe(false);

    // Super-admin can grant admin using authenticated user ID (UUID)
    expect(
      authorizeRoleChange({
        actorId: UUID_SUPER,
        actorRole: 'super_admin',
        targetUserId: UUID_USER1,
        currentTargetRole: 'user',
        nextRole: 'admin',
        remainingSuperAdmins: 1,
      }).allowed
    ).toBe(true);

    // Ordinary admin cannot suspend another admin
    expect(
      authorizeUserStatusChange({
        actorId: UUID_ADMIN,
        actorRole: 'admin',
        targetUserId: UUID_SUPER,
        targetRole: 'super_admin',
      }).allowed
    ).toBe(false);
  });

  it('allows authorized admins to award arbitrary FP amounts with full audit fields', () => {
    const denied = authorizeFpReward({
      actorId: UUID_USER1,
      actorRole: 'user',
      recipientId: UUID_USER2,
      amountFp: 500,
      reason: 'Unauthorized attempt',
    });
    expect(denied.allowed).toBe(false);

    const granted = authorizeFpReward({
      actorId: UUID_ADMIN,
      actorRole: 'admin',
      recipientId: UUID_USER1,
      amountFp: 1_000_000, // no finite admin reward cap
      reason: 'Seasonal leaderboard championship prize',
      timestamp: '2026-12-08T12:00:00Z',
    });
    expect(granted.allowed).toBe(true);
    if (granted.allowed) {
      expect(granted.record.administratorId).toBe(UUID_ADMIN);
      expect(granted.record.recipientId).toBe(UUID_USER1);
      expect(granted.record.amountFp).toBe(1_000_000);
      expect(granted.record.reason).toBe('Seasonal leaderboard championship prize');
      expect(granted.record.timestamp).toBe('2026-12-08T12:00:00Z');
    }
  });
});

describe('13. Invalid & suspicious cryptocurrency screening + synthetic backtest honesty', () => {
  const now = Date.parse('2026-12-08T12:00:00Z');
  const fresh = '2026-12-08T11:30:00Z';

  it('screens wrapped assets, wash trading volume, illiquid turnover, extreme swings, stale data, and scams', () => {
    expect(isWrappedOrDerivativeAsset({ providerAssetId: 'wrapped-bitcoin', symbol: 'WBTC', name: 'Wrapped Bitcoin' })).toBe(true);
    expect(isWrappedOrDerivativeAsset({ providerAssetId: 'weth', symbol: 'WETH', name: 'Wrapped Ether' })).toBe(true);

    const wash = screenCryptoAsset(
      {
        providerAssetId: 'wash-coin',
        symbol: 'WASH',
        name: 'Wash Coin',
        currentPriceUsd: 1,
        marketCapUsd: 20_000_000,
        volume24hUsd: 200_000_000, // 10x turnover
        change24hPct: 5,
        observedAt: fresh,
      },
      {},
      now
    );
    expect(wash.eligible).toBe(false);
    expect(wash.flags).toContain('SUSPICIOUS_WASH_VOLUME');
    expect(wash.disclaimer).toBe(AUTOMATED_SCREENING_DISCLAIMER);

    const illiquid = screenCryptoAsset(
      {
        providerAssetId: 'dead-coin',
        symbol: 'DEAD',
        name: 'Dead Coin',
        currentPriceUsd: 1,
        marketCapUsd: 500_000_000,
        volume24hUsd: 120_000, // 0.024% turnover
        change24hPct: 0.1,
        observedAt: fresh,
      },
      {},
      now
    );
    expect(illiquid.eligible).toBe(false);
    expect(illiquid.flags).toContain('ILLIQUID_TURNOVER');

    const scam = screenCryptoAsset(
      {
        providerAssetId: 'claim-voucher',
        symbol: 'AIRDROP',
        name: 'Claim Reward Voucher visit scam.xyz',
        currentPriceUsd: 1,
        marketCapUsd: 50_000_000,
        volume24hUsd: 1_000_000,
        change24hPct: 2,
        observedAt: fresh,
      },
      {},
      now
    );
    expect(scam.eligible).toBe(false);
    expect(scam.flags).toContain('SCAM_RISK_INDICATOR');

    const stale = screenCryptoAsset(
      {
        providerAssetId: 'stale-coin',
        symbol: 'STALE',
        name: 'Stale Coin',
        currentPriceUsd: 10,
        marketCapUsd: 100_000_000,
        volume24hUsd: 5_000_000,
        change24hPct: 1,
        observedAt: '2026-12-01T00:00:00Z',
      },
      {},
      now
    );
    expect(stale.eligible).toBe(false);
    expect(stale.flags).toContain('STALE_MARKET_DATA');
  });

  it('deduplicates duplicate symbols/ids keeping highest market-cap canonical asset', () => {
    const { unique, duplicates } = deduplicateMarketAssets([
      { providerAssetId: 'fake-sol', symbol: 'SOL', marketCapUsd: 15_000_000, marketCapRank: 900 },
      { providerAssetId: 'solana', symbol: 'SOL', marketCapUsd: 80_000_000_000, marketCapRank: 5 },
    ]);
    expect(unique).toHaveLength(1);
    expect(unique[0].providerAssetId).toBe('solana');
    expect(duplicates).toHaveLength(1);
    expect(duplicates[0].providerAssetId).toBe('fake-sol');
  });

  it('runs synthetic scoring backtest across all 5 regimes and explicitly flags non-historical status', () => {
    const suite = runScoringBacktestSuite();
    expect(suite.isHistoricallyValidated).toBe(false);
    expect(suite.dataSource).toBe('synthetic_scenario_simulation');
    expect(suite.reports.length).toBe(20); // 5 regimes x 4 formulas

    // In pump_manipulation, winsorized_mean_v2 caps the +400% pump outlier much better than raw_sum_v1
    const rawPump = suite.reports.find((r) => r.regime === 'pump_manipulation' && r.formula === 'raw_sum_v1')!;
    const winPump = suite.reports.find((r) => r.regime === 'pump_manipulation' && r.formula === 'winsorized_mean_v2')!;
    const rawPumpScore = rawPump.rankings.find((x) => x.archetype === 'pump_chaser')!.score;
    const winPumpScore = winPump.rankings.find((x) => x.archetype === 'pump_chaser')!.score;
    expect(rawPumpScore).toBeGreaterThan(500);
    expect(winPumpScore).toBeLessThan(100);
  });
});
