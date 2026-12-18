/**
 * Prize-pool accounting and tie-splitting payout engine.
 *
 * All currency values are USDC base units (bigint, 6 decimals: 1 USDC = 1_000_000n).
 *
 * Financial invariants:
 * 1. No fee for depositing USDC, and no additional fee charged on top of a participant's entry.
 * 2. The 5% platform fee (500 bps) applies to total gross competition funding
 *    (participant entry pools + verified admin prize contributions), including admin-funded
 *    free-to-play competitions; 95% remains available for prizes.
 * 3. On cancellation, participants and admins receive 100% of their gross contributions back
 *    (0% platform fee retained).
 * 4. Admin prize contributions are tracked separately from participant entry pools
 *    and require on-chain verification metadata from an administrator's wallet.
 * 5. Simulated funding is NEVER represented as real on-chain funding.
 * 6. Players tied in rank equally share the combined prize allocations for the
 *    positions they collectively occupy.
 */

export const PLATFORM_FEE_BPS = 500n; // 5%
export const BPS_DENOMINATOR = 10_000n;
export const BASE_SEPOLIA_CHAIN_ID = 84532;

/** Approved ranked payout schedule (weights applied to net prize pool after 5% platform fee). */
export const DEFAULT_PAYOUT_WEIGHTS_TOP5 = [28, 24, 20, 15, 13] as const;

export function getRankedPayoutWeights(participantCount: number): number[] {
  if (!Number.isInteger(participantCount) || participantCount < 0) {
    throw new PrizePoolError('INVALID_INPUT', 'participantCount must be a non-negative integer.');
  }
  if (participantCount === 0) return [];
  const winnerCount = participantCount === 1 ? 1 : Math.floor(participantCount / 2);
  if (winnerCount === 5) return [...DEFAULT_PAYOUT_WEIGHTS_TOP5];
  // Deterministic fallback: linear descending weights for non-10-player competitions.
  return Array.from({ length: winnerCount }, (_, i) => winnerCount - i);
}

export function validatePayoutWeights(weights: readonly number[], participantCount: number): void {
  const expected = participantCount === 0 ? 0 : participantCount === 1 ? 1 : Math.floor(participantCount / 2);
  if (weights.length !== expected) {
    throw new PrizePoolError('INVALID_INPUT', `Expected ${expected} payout weights for ${participantCount} participants.`);
  }
  if (weights.some((w) => !Number.isSafeInteger(w) || w <= 0)) {
    throw new PrizePoolError('INVALID_INPUT', 'Payout weights must be positive safe integers.');
  }
}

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
  /** 5% platform fee applied to combined gross funding (participantEntryPool + verifiedAdminContributionPool) */
  platformFee: bigint;
  /** Informational 95% participant share after 5% fee */
  netParticipantPool: bigint;
  /** Gross verified on-chain admin contributions (subject to the same 5% combined gross platform fee; 100% refundable on cancel) */
  verifiedAdminContributionPool: bigint;
  /** Simulated/unverified admin contributions (kept strictly separate, never counted as real on-chain funding) */
  unverifiedSimulatedContributionPool: bigint;
  /** Total real distributable prize pool = (participantEntryPool + verifiedAdminContributionPool) - platformFee */
  totalDistributablePrizePool: bigint;
  /** Deposits into in-app wallet are never subject to platform fee */
  depositFeeBps: 0n;
  /** Admin contributions are subject to the same platform fee bps as participant entries (500 bps = 5%) */
  adminContributionFeeBps: bigint;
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
    if (contribution.chainId !== BASE_SEPOLIA_CHAIN_ID) {
      throw new PrizePoolError('UNVERIFIED_ONCHAIN_CLAIM', 'Funding must be verified on Base Sepolia.');
    }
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
  if (feeBps !== PLATFORM_FEE_BPS) {
    throw new PrizePoolError('INVALID_INPUT', 'Competition fee must be 5% of gross funding.');
  }

  const participantEntryPool = BigInt(input.acceptedParticipantCount) * input.entryFeeUsdcBaseUnits;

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

  // 5% platform fee applies to combined gross funding (participant entries + verified admin contributions).
  const grossFunding = participantEntryPool + verifiedAdminContributionPool;
  const platformFee = (grossFunding * feeBps) / BPS_DENOMINATOR;
  const netParticipantPool = participantEntryPool - (participantEntryPool * feeBps) / BPS_DENOMINATOR;
  const totalDistributablePrizePool = grossFunding - platformFee;

  return {
    participantEntryPool,
    platformFee,
    netParticipantPool,
    verifiedAdminContributionPool,
    unverifiedSimulatedContributionPool,
    totalDistributablePrizePool,
    depositFeeBps: 0n,
    adminContributionFeeBps: feeBps,
    hasVerifiedOnChainAdminFunding: verifiedAdminContributionPool > 0n,
  };
}

export interface FlexibleStakeValidationInput {
  stakeBaseUnits: bigint;
  minStakeBaseUnits: bigint;
  maxStakeBaseUnits: bigint;
  availableBalanceBaseUnits?: bigint;
}

export function validateFlexibleStakeAmount(input: FlexibleStakeValidationInput): {
  valid: boolean;
  reason: string | null;
} {
  if (input.minStakeBaseUnits <= 0n || input.maxStakeBaseUnits < input.minStakeBaseUnits) {
    return { valid: false, reason: 'Competition stake limits are invalid.' };
  }
  if (input.stakeBaseUnits <= 0n) {
    return { valid: false, reason: 'Stake amount must be greater than zero.' };
  }
  if (input.stakeBaseUnits < input.minStakeBaseUnits || input.stakeBaseUnits > input.maxStakeBaseUnits) {
    return {
      valid: false,
      reason: `Stake ${input.stakeBaseUnits} is outside allowed range [${input.minStakeBaseUnits}..${input.maxStakeBaseUnits}].`,
    };
  }
  if (
    input.availableBalanceBaseUnits !== undefined &&
    input.stakeBaseUnits > input.availableBalanceBaseUnits
  ) {
    return {
      valid: false,
      reason: `Insufficient available USDC balance (${input.availableBalanceBaseUnits} < ${input.stakeBaseUnits}).`,
    };
  }
  return { valid: true, reason: null };
}

export interface FlexibleStakeAccountingInput {
  participantStakesUsdcBaseUnits: readonly bigint[];
  minStakeUsdcBaseUnits: bigint;
  maxStakeUsdcBaseUnits: bigint;
  adminContributions?: readonly AdminPrizeContribution[];
  platformFeeBps?: bigint;
}

/**
 * Exact flexible-stake prize pool accounting matching CompetitionEscrow.sol:
 * - Validates every participant stake against [minStakeUsdcBaseUnits, maxStakeUsdcBaseUnits].
 * - Computes 5% platform fee on combined gross funding (participant entries + verified admin contributions):
 *   floor((participantEntryPool + verifiedAdminContributionPool) * 500 / 10000), matching Solidity.
 */
export function calculateFlexibleStakePrizePoolAccounting(
  input: FlexibleStakeAccountingInput
): PrizePoolAccountingResult {
  const feeBps = input.platformFeeBps ?? PLATFORM_FEE_BPS;
  if (feeBps < 0n || feeBps > BPS_DENOMINATOR) {
    throw new PrizePoolError('INVALID_INPUT', 'platformFeeBps must be between 0 and 10000.');
  }
  if (input.minStakeUsdcBaseUnits <= 0n || input.maxStakeUsdcBaseUnits < input.minStakeUsdcBaseUnits) {
    throw new PrizePoolError('INVALID_INPUT', 'Invalid flexible stake min/max bounds.');
  }

  let participantEntryPool = 0n;

  for (const stake of input.participantStakesUsdcBaseUnits) {
    const check = validateFlexibleStakeAmount({
      stakeBaseUnits: stake,
      minStakeBaseUnits: input.minStakeUsdcBaseUnits,
      maxStakeBaseUnits: input.maxStakeUsdcBaseUnits,
    });
    if (!check.valid) {
      throw new PrizePoolError('INVALID_INPUT', check.reason ?? 'Invalid participant stake.');
    }
    participantEntryPool += stake;
  }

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

  const grossFunding = participantEntryPool + verifiedAdminContributionPool;
  const platformFee = (grossFunding * feeBps) / BPS_DENOMINATOR;
  const netParticipantPool = participantEntryPool - (participantEntryPool * feeBps) / BPS_DENOMINATOR;

  return {
    participantEntryPool,
    platformFee,
    netParticipantPool,
    verifiedAdminContributionPool,
    unverifiedSimulatedContributionPool,
    totalDistributablePrizePool: grossFunding - platformFee,
    depositFeeBps: 0n,
    adminContributionFeeBps: feeBps,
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
