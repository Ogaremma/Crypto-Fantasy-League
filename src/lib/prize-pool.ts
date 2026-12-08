/**
 * Prize-pool accounting and tie-splitting payout engine.
 *
 * All currency values are USDC base units (bigint, 6 decimals: 1 USDC = 1_000_000n).
 *
 * Financial invariants:
 * 1. The 5% platform fee (500 bps) applies ONLY to accepted participant entry pools.
 * 2. Platform fees NEVER apply to user deposits or admin prize contributions.
 * 3. Admin prize contributions are tracked separately from participant entry pools
 *    and require on-chain verification metadata from an administrator's wallet.
 * 4. Simulated funding is NEVER represented as real on-chain funding.
 * 5. Players tied in rank equally share the combined prize allocations for the
 *    positions they collectively occupy.
 */

export const PLATFORM_FEE_BPS = 500n; // 5%
export const BPS_DENOMINATOR = 10_000n;
export const BASE_SEPOLIA_CHAIN_ID = 84532;

export type FundingVerificationStatus = 'unfunded' | 'simulated_test_only' | 'verified_onchain';

export interface AdminPrizeContribution {
  amountUsdcBaseUnits: bigint;
  adminWalletAddress: `0x${string}`;
  txHash: `0x${string}` | null;
  chainId: number;
  verificationStatus: FundingVerificationStatus;
}

export interface PrizePoolAccountingInput {
  acceptedParticipantCount: number;
  entryFeeUsdcBaseUnits: bigint;
  adminContributions?: readonly AdminPrizeContribution[];
  platformFeeBps?: bigint;
}

export interface PrizePoolAccountingResult {
  /** Gross accepted participant entry pool before fee */
  participantEntryPool: bigint;
  /** 5% platform fee applied ONLY to participantEntryPool */
  platformFee: bigint;
  /** Net participant pool after 5% platform fee */
  netParticipantPool: bigint;
  /** Verified on-chain admin contributions (0% platform fee) */
  verifiedAdminContributionPool: bigint;
  /** Simulated/unverified admin contributions (kept strictly separate, never counted as real on-chain funding) */
  unverifiedSimulatedContributionPool: bigint;
  /** Total real distributable prize pool = netParticipantPool + verifiedAdminContributionPool */
  totalDistributablePrizePool: bigint;
  /** Deposits are never subject to platform fee */
  depositFeeBps: 0n;
  /** Admin contributions are never subject to platform fee */
  adminContributionFeeBps: 0n;
  /** True only when on-chain funding has been verified */
  hasVerifiedOnChainAdminFunding: boolean;
}

export class PrizePoolError extends Error {
  code: 'INVALID_INPUT' | 'UNVERIFIED_ONCHAIN_CLAIM' | 'PAID_COMPETITIONS_DISABLED';
  constructor(code: PrizePoolError['code'], message: string) {
    super(message);
    this.code = code;
  }
}

export function validateAdminContribution(contribution: AdminPrizeContribution): void {
  if (contribution.amountUsdcBaseUnits < 0n) {
    throw new PrizePoolError('INVALID_INPUT', 'Admin contribution amount cannot be negative.');
  }
  if (!/^0x[a-fA-F0-9]{40}$/.test(contribution.adminWalletAddress)) {
    throw new PrizePoolError('INVALID_INPUT', 'Invalid administrator wallet address.');
  }
  if (contribution.verificationStatus === 'verified_onchain') {
    if (!contribution.txHash || !/^0x[a-fA-F0-9]{64}$/.test(contribution.txHash)) {
      throw new PrizePoolError(
        'UNVERIFIED_ONCHAIN_CLAIM',
        'Verified on-chain admin contribution requires a valid 32-byte transaction hash.'
      );
    }
  }
}

export function calculatePrizePoolAccounting(
  input: PrizePoolAccountingInput
): PrizePoolAccountingResult {
  if (!Number.isInteger(input.acceptedParticipantCount) || input.acceptedParticipantCount < 0) {
    throw new PrizePoolError('INVALID_INPUT', 'acceptedParticipantCount must be a non-negative integer.');
  }
  if (input.entryFeeUsdcBaseUnits < 0n) {
    throw new PrizePoolError('INVALID_INPUT', 'entryFeeUsdcBaseUnits cannot be negative.');
  }
  const feeBps = input.platformFeeBps ?? PLATFORM_FEE_BPS;
  if (feeBps < 0n || feeBps > BPS_DENOMINATOR) {
    throw new PrizePoolError('INVALID_INPUT', 'platformFeeBps must be between 0 and 10000.');
  }

  const participantEntryPool = BigInt(input.acceptedParticipantCount) * input.entryFeeUsdcBaseUnits;
  // 5% platform fee applies ONLY to accepted participant entry pools.
  const platformFee = (participantEntryPool * feeBps) / BPS_DENOMINATOR;
  const netParticipantPool = participantEntryPool - platformFee;

  let verifiedAdminContributionPool = 0n;
  let unverifiedSimulatedContributionPool = 0n;

  for (const c of input.adminContributions ?? []) {
    validateAdminContribution(c);
    if (c.verificationStatus === 'verified_onchain') {
      verifiedAdminContributionPool += c.amountUsdcBaseUnits;
    } else if (c.verificationStatus === 'simulated_test_only') {
      unverifiedSimulatedContributionPool += c.amountUsdcBaseUnits;
    }
  }

  const totalDistributablePrizePool = netParticipantPool + verifiedAdminContributionPool;

  return {
    participantEntryPool,
    platformFee,
    netParticipantPool,
    verifiedAdminContributionPool,
    unverifiedSimulatedContributionPool,
    totalDistributablePrizePool,
    depositFeeBps: 0n,
    adminContributionFeeBps: 0n,
    hasVerifiedOnChainAdminFunding: verifiedAdminContributionPool > 0n,
  };
}

export interface RankedParticipant {
  userId: string;
  score: number;
}

export interface TieAwarePayoutRow {
  userId: string;
  score: number;
  rank: number; // competition ranking (1, 1, 3 style)
  tiedCount: number;
  positionsCovered: number[]; // e.g., [1, 2] for a 2-way tie for 1st
  payoutUsdcBaseUnits: bigint;
}

export interface TieAwarePayoutResult {
  payouts: TieAwarePayoutRow[];
  totalDistributed: bigint;
  undistributedDust: bigint;
}

/**
 * Distributes position-based prize allocations across ranked participants using the agreed tie rule:
 * players tied in position share the combined prize allocations for those positions equally.
 *
 * `positionAllocations` is 0-indexed (index 0 = 1st place allocation, index 1 = 2nd place, etc.).
 * Any positions beyond `positionAllocations.length` have 0n allocation.
 */
export function calculateTieAwarePayouts(
  participants: readonly RankedParticipant[],
  positionAllocations: readonly bigint[]
): TieAwarePayoutResult {
  if (participants.length === 0) {
    return { payouts: [], totalDistributed: 0n, undistributedDust: 0n };
  }

  for (const alloc of positionAllocations) {
    if (alloc < 0n) {
      throw new PrizePoolError('INVALID_INPUT', 'Position allocations cannot be negative.');
    }
  }

  // Deterministic sort: score descending, then userId ascending for stable ordering within ties.
  const sorted = [...participants].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.userId.localeCompare(b.userId);
  });

  const payouts: TieAwarePayoutRow[] = [];
  let totalAllocatedPool = 0n;
  for (let pos = 0; pos < Math.min(sorted.length, positionAllocations.length); pos++) {
    totalAllocatedPool += positionAllocations[pos];
  }

  let idx = 0;
  let totalDistributed = 0n;

  while (idx < sorted.length) {
    const score = sorted[idx].score;
    let end = idx + 1;
    while (end < sorted.length && sorted[end].score === score) {
      end++;
    }

    const rank = idx + 1;
    const tiedCount = end - idx;
    const positionsCovered: number[] = [];
    let combinedAllocation = 0n;

    for (let pos = idx; pos < end; pos++) {
      positionsCovered.push(pos + 1);
      if (pos < positionAllocations.length) {
        combinedAllocation += positionAllocations[pos];
      }
    }

    const equalShare = combinedAllocation / BigInt(tiedCount);

    for (let k = idx; k < end; k++) {
      payouts.push({
        userId: sorted[k].userId,
        score: sorted[k].score,
        rank,
        tiedCount,
        positionsCovered,
        payoutUsdcBaseUnits: equalShare,
      });
      totalDistributed += equalShare;
    }

    idx = end;
  }

  return {
    payouts,
    totalDistributed,
    undistributedDust: totalAllocatedPool - totalDistributed,
  };
}
