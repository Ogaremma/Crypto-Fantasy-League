/**
 * @jest-environment node
 */
import {
  BPS_DENOMINATOR,
  DEFAULT_PAYOUT_WEIGHTS_TOP5,
  PLATFORM_FEE_BPS,
  calculatePrizePoolAccounting,
  calculateTieAwarePayouts,
  getRankedPayoutWeights,
  validatePayoutWeights,
} from '@/lib/prize-pool';
import { simulateTieAwarePayouts } from '@backend/escrow/settlement';

const USDC = 1_000_000n;

function allocate(pool: bigint, weights: readonly number[]): bigint[] {
  const total = BigInt(weights.reduce((s, w) => s + w, 0));
  const out = weights.map((w) => (pool * BigInt(w)) / total);
  const dust = pool - out.reduce((s, a) => s + a, 0n);
  if (dust > 0n && out.length > 0) out[0] += dust;
  return out;
}

describe('approved ranked payout model (28:24:20:15:13, top 50%)', () => {
  it('computes exact 100 USDC example: 5 fee, 95 net, fixed ranked payouts', () => {
    const accounting = calculatePrizePoolAccounting({
      acceptedParticipantCount: 10,
      entryFeeUsdcBaseUnits: 10n * USDC, // 10 players * 10 USDC = 100 USDC gross
      adminContributions: [],
    });
    expect(accounting.platformFee).toBe(5n * USDC);
    expect(accounting.netParticipantPool).toBe(95n * USDC);
    expect(accounting.totalDistributablePrizePool).toBe(95n * USDC);

    const weights = getRankedPayoutWeights(10);
    expect(weights).toEqual([28, 24, 20, 15, 13]);
    validatePayoutWeights(weights, 10);

    const amounts = allocate(accounting.totalDistributablePrizePool, weights);
    expect(amounts).toEqual([26_600_000n, 22_800_000n, 19_000_000n, 14_250_000n, 12_350_000n]);
    expect(amounts.reduce((s, a) => s + a, 0n)).toBe(95n * USDC);
  });

  it('applies 5% fee to combined gross funding (participant + verified admin) with six-decimal integer math', () => {
    const accounting = calculatePrizePoolAccounting({
      acceptedParticipantCount: 10,
      entryFeeUsdcBaseUnits: 10n * USDC,
      adminContributions: [
        {
          amountUsdcBaseUnits: 50n * USDC,
          adminWalletAddress: '0x1111111111111111111111111111111111111111',
          txHash: `0x${'a'.repeat(64)}`,
          chainId: 84532,
          verificationStatus: 'verified_onchain',
        },
      ],
    });
    // gross 150 USDC => fee 7.5 USDC, distributable 142.5 USDC
    expect(accounting.platformFee).toBe((150n * USDC * PLATFORM_FEE_BPS) / BPS_DENOMINATOR);
    expect(accounting.platformFee).toBe(7_500_000n);
    expect(accounting.totalDistributablePrizePool).toBe(142_500_000n);
  });

  it('uses top-50% winner cap and deterministic tie splitting without over-distribution', () => {
    const plan = simulateTieAwarePayouts({
      competitionId: 'c1',
      scoringVersion: 'v1',
      entryFeeUsdcBaseUnits: 10n * USDC,
      positionWeights: DEFAULT_PAYOUT_WEIGHTS_TOP5 as unknown as number[],
      participants: [
        { userId: 'u1', score: 10, walletAddress: '0x1000000000000000000000000000000000000001' },
        { userId: 'u2', score: 9,  walletAddress: '0x1000000000000000000000000000000000000002' },
        { userId: 'u3', score: 9,  walletAddress: '0x1000000000000000000000000000000000000003' }, // tie crosses cutoff boundary
        { userId: 'u4', score: 8,  walletAddress: '0x1000000000000000000000000000000000000004' },
        { userId: 'u5', score: 7,  walletAddress: '0x1000000000000000000000000000000000000005' },
        { userId: 'u6', score: 6,  walletAddress: '0x1000000000000000000000000000000000000006' },
        { userId: 'u7', score: 5,  walletAddress: '0x1000000000000000000000000000000000000007' },
        { userId: 'u8', score: 4,  walletAddress: '0x1000000000000000000000000000000000000008' },
        { userId: 'u9', score: 3,  walletAddress: '0x1000000000000000000000000000000000000009' },
        { userId: 'u10', score: 2, walletAddress: '0x1000000000000000000000000000000000000010' },
      ],
      adminContributions: [],
    });

    expect(plan.baseWinnerCap).toBe(5);
    expect(plan.totalDistributableBaseUnits).toBe(95n * USDC);
    // u2/u3 tie for 2nd+3rd positions: they share 22.8 + 19.0 = 41.8 USDC equally => 20.9 each.
    const byUser = new Map(plan.winnerUserIds.map((id, i) => [id, plan.amounts[i]]));
    expect(byUser.get('u1')).toBe(26_600_000n);
    expect(byUser.get('u2')).toBe(20_900_000n);
    expect(byUser.get('u3')).toBe(20_900_000n);
    expect(byUser.get('u4')).toBe(14_250_000n);
    expect(byUser.get('u5')).toBe(12_350_000n);
    expect(byUser.has('u6')).toBe(false);
    const total = plan.amounts.reduce((s, a) => s + a, 0n) + plan.roundingDustBaseUnits;
    expect(total).toBe(plan.totalDistributableBaseUnits);
    expect(plan.amounts.reduce((s, a) => s + a, 0n)).toBeLessThanOrEqual(plan.totalDistributableBaseUnits);
  });

  it('handles exact ties deterministically and never distributes more than pool', () => {
    const pool = 95n * USDC;
    const allocations = allocate(pool, DEFAULT_PAYOUT_WEIGHTS_TOP5);
    const result = calculateTieAwarePayouts(
      [
        { userId: 'b', score: 100 },
        { userId: 'a', score: 100 }, // same score, id decides stable order
        { userId: 'c', score: 50 },
      ],
      allocations
    );
    expect(result.payouts[0].userId).toBe('a');
    expect(result.payouts[1].userId).toBe('b');
    expect(result.totalDistributed + result.undistributedDust).toBe(allocations[0] + allocations[1] + allocations[2]);
    expect(result.totalDistributed).toBeLessThanOrEqual(pool);
  });
});
