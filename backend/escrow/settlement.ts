import { keccak256, toBytes } from 'viem';
import {
  BPS_DENOMINATOR,
  PLATFORM_FEE_BPS,
  calculatePrizePoolAccounting,
  calculateTieAwarePayouts,
  getRankedPayoutWeights,
  validateAdminContribution,
  validatePayoutWeights,
  type AdminPrizeContribution,
  type RankedParticipant,
} from '@/lib/prize-pool';

export interface EscrowSettlementInput {
  competitionId: string;
  scoringVersion: string;
  entryFeeUsdcBaseUnits: bigint;
  /** Optional explicit per-participant verified stakes (for flexible-stake competitions; overrides N * entryFeeUsdcBaseUnits). */
  participantStakesUsdcBaseUnits?: readonly bigint[];
  participants: ReadonlyArray<RankedParticipant & { walletAddress: `0x${string}` }>;
  adminContributions?: readonly AdminPrizeContribution[];
  /** Optional explicit weights. Defaults to approved ranked schedule for the winner cap. */
  positionWeights?: readonly number[];
}

export interface EscrowSettlementPlan {
  competitionId: string;
  scoringVersion: string;
  resultHash: `0x${string}`;
  baseWinnerCap: number;
  cutoffTieCount: number;
  platformFeeBaseUnits: bigint;
  netParticipantPoolBaseUnits: bigint;
  verifiedAdminPoolBaseUnits: bigint;
  totalDistributableBaseUnits: bigint;
  winners: `0x${string}`[];
  winnerUserIds: string[];
  amounts: bigint[];
  roundingDustBaseUnits: bigint;
  idempotencyKey: string;
}

/**
 * Computes a deterministic keccak256 commitment over the finalized competition ranking snapshot.
 * Stored immutably on-chain in CompetitionEscrow.settleCompetition(..., resultHash).
 */
export function computeCompetitionResultHash(
  competitionId: string,
  scoringVersion: string,
  participants: readonly RankedParticipant[]
): `0x${string}` {
  const canonical = [...participants]
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.userId.localeCompare(b.userId)))
    .map((p) => `${p.userId}:${p.score.toFixed(6)}`)
    .join('|');
  return keccak256(toBytes(`cfl:settlement:v1:${competitionId}:${scoringVersion}:${canonical}`));
}

/**
 * Builds an exact, deterministic settlement payload matching CompetitionEscrow.sol invariants:
 * - 5% platform fee on combined gross competition funding (participant entries + verified admin contributions).
 * - Remaining 95% of combined gross funding is available for competition prizes.
 * - Top 50% winner cap (`max(1, floor(N / 2))`) with equal tie-splitting across tied positions,
 *   including ties spanning the 50% cutoff boundary.
 * - Integer-division rounding dust (< winners.length) tracked transparently.
 */
export function simulateTieAwarePayouts(input: EscrowSettlementInput): EscrowSettlementPlan {
  const n = input.participants.length;
  if (n === 0) {
    throw new Error('Cannot build settlement plan for zero participants.');
  }

  let accounting: {
    platformFee: bigint;
    netParticipantPool: bigint;
    verifiedAdminContributionPool: bigint;
    totalDistributablePrizePool: bigint;
  };

  if (input.participantStakesUsdcBaseUnits && input.participantStakesUsdcBaseUnits.length > 0) {
    const participantEntryPool = input.participantStakesUsdcBaseUnits.reduce((sum, s) => {
      if (s < 0n) throw new Error('Participant stake cannot be negative.');
      return sum + s;
    }, 0n);
    let verifiedAdminContributionPool = 0n;
    for (const c of input.adminContributions ?? []) {
      validateAdminContribution(c);
      if (c.verificationStatus === 'verified_onchain') {
        verifiedAdminContributionPool += c.amountUsdcBaseUnits;
      }
    }
    const grossFunding = participantEntryPool + verifiedAdminContributionPool;
    const platformFee = (grossFunding * PLATFORM_FEE_BPS) / BPS_DENOMINATOR;
    const netParticipantPool =
      participantEntryPool - (participantEntryPool * PLATFORM_FEE_BPS) / BPS_DENOMINATOR;
    accounting = {
      platformFee,
      netParticipantPool,
      verifiedAdminContributionPool,
      totalDistributablePrizePool: grossFunding - platformFee,
    };
  } else {
    accounting = calculatePrizePoolAccounting({
      acceptedParticipantCount: n,
      entryFeeUsdcBaseUnits: input.entryFeeUsdcBaseUnits,
      adminContributions: input.adminContributions,
    });
  }

  const baseWinnerCap = n <= 1 ? 1 : Math.floor(n / 2);
  const weights = input.positionWeights ?? getRankedPayoutWeights(n);
  validatePayoutWeights(weights, n);
  if (weights.length !== baseWinnerCap) {
    throw new Error('Simulation requires positive weights for every payable position.');
  }

  const totalWeight = BigInt(weights.reduce((s, w) => s + w, 0));
  const pool = accounting.totalDistributablePrizePool;

  const positionAllocations: bigint[] = weights.map((w) =>
    totalWeight > 0n ? (pool * BigInt(w)) / totalWeight : 0n
  );

  // Allocate any weight-division remainder to 1st position before tie-splitting so sum(positionAllocations) == pool.
  const allocSum = positionAllocations.reduce((s, a) => s + a, 0n);
  if (pool > allocSum && positionAllocations.length > 0) {
    positionAllocations[0] += pool - allocSum;
  }

  const tieResult = calculateTieAwarePayouts(input.participants, positionAllocations);
  const walletByUserId = new Map(input.participants.map((p) => [p.userId, p.walletAddress]));

  const paidRows = tieResult.payouts.filter((r) => r.payoutUsdcBaseUnits > 0n);
  const cutoffTieCount = Math.max(0, paidRows.length - baseWinnerCap);
  const winners = paidRows.map((r) => walletByUserId.get(r.userId)!);
  const winnerUserIds = paidRows.map((r) => r.userId);
  const amounts = paidRows.map((r) => r.payoutUsdcBaseUnits);
  const resultHash = computeCompetitionResultHash(
    input.competitionId,
    input.scoringVersion,
    input.participants
  );

  return {
    competitionId: input.competitionId,
    scoringVersion: input.scoringVersion,
    resultHash,
    baseWinnerCap,
    cutoffTieCount,
    platformFeeBaseUnits: accounting.platformFee,
    netParticipantPoolBaseUnits: accounting.netParticipantPool,
    verifiedAdminPoolBaseUnits: accounting.verifiedAdminContributionPool,
    totalDistributableBaseUnits: pool,
    winners,
    winnerUserIds,
    amounts,
    roundingDustBaseUnits: tieResult.undistributedDust,
    idempotencyKey: `escrow_settle:${input.competitionId}:${resultHash}`,
  };
}

export interface SettlementReconciliationResult {
  matches: boolean;
  discrepancies: string[];
}

export interface AdminSelectedSettlementInput {
  competitionId: string;
  scoringVersion: string;
  approvalBatchId: string;
  /** Total confirmed participant count, used for the top-50% payout cap (not the selected winner count). */
  totalParticipantCount: number;
  participantGrossBaseUnits: bigint;
  adminContributions?: readonly AdminPrizeContribution[];
  selected: ReadonlyArray<{ userId: string; walletAddress: `0x${string}`; amountBaseUnits: bigint }>;
}

/**
 * Builds a deterministic settlement plan for admin-selected winners while preserving the exact
 * 5% combined-gross fee and top-50% participant payout cap used by automatic settlement.
 */
export function buildAdminSelectedSettlementPlan(input: AdminSelectedSettlementInput): EscrowSettlementPlan {
  const n = input.totalParticipantCount;
  if (!Number.isSafeInteger(n) || n <= 0) {
    throw new Error('Cannot build admin-selected settlement plan without confirmed participants.');
  }
  if (input.participantGrossBaseUnits < 0n) {
    throw new Error('Participant gross funding cannot be negative.');
  }

  const baseWinnerCap = n <= 1 ? 1 : Math.floor(n / 2);
  if (input.selected.length < 1) {
    throw new Error('Admin-selected settlement requires at least one approved winner.');
  }
  if (!input.approvalBatchId || input.selected.length !== baseWinnerCap) {
    throw new Error(
      `Approval batch must fill the top-50% payout cap (${baseWinnerCap}) for ${n} participants.`
    );
  }

  const seenUsers = new Set<string>();
  const seenWallets = new Set<string>();
  for (const p of input.selected) {
    if (seenUsers.has(p.userId)) throw new Error('Admin-selected winners must be unique users.');
    const wallet = p.walletAddress.toLowerCase();
    if (seenWallets.has(wallet)) throw new Error('Admin-selected winners must be unique wallet addresses.');
    seenUsers.add(p.userId);
    seenWallets.add(wallet);
  }

  let verifiedAdminContributionPool = 0n;
  for (const c of input.adminContributions ?? []) {
    validateAdminContribution(c);
    if (c.verificationStatus === 'verified_onchain') {
      verifiedAdminContributionPool += c.amountUsdcBaseUnits;
    }
  }

  const grossFunding = input.participantGrossBaseUnits + verifiedAdminContributionPool;
  const platformFee = (grossFunding * PLATFORM_FEE_BPS) / BPS_DENOMINATOR;
  const totalDistributablePrizePool = grossFunding - platformFee;
  const netParticipantPool =
    input.participantGrossBaseUnits -
    (input.participantGrossBaseUnits * PLATFORM_FEE_BPS) / BPS_DENOMINATOR;

  const amounts = input.selected.map(p => p.amountBaseUnits);
  if (amounts.some((a, i) => typeof a !== 'bigint' || a <= 0n || (i > 0 && a >= amounts[i - 1]))) {
    throw new Error('Approved payouts must be positive and strictly decreasing by rank.');
  }
  if (amounts.reduce((sum, a) => sum + a, 0n) !== totalDistributablePrizePool) {
    throw new Error(`Approved payouts must exactly match the prize pool after the 5% fee (${totalDistributablePrizePool} USDC base units).`);
  }

  const winners = input.selected.map((p) => p.walletAddress);
  const winnerUserIds = input.selected.map((p) => p.userId);
  const resultHash = computeAdminSelectedResultHash({
    competitionId: input.competitionId,
    scoringVersion: input.scoringVersion,
    approvalBatchId: input.approvalBatchId,
    winnerUserIds,
    winners,
    amounts,
  });

  return {
    competitionId: input.competitionId,
    scoringVersion: input.scoringVersion,
    resultHash,
    baseWinnerCap,
    cutoffTieCount: 0,
    platformFeeBaseUnits: platformFee,
    netParticipantPoolBaseUnits: netParticipantPool,
    verifiedAdminPoolBaseUnits: verifiedAdminContributionPool,
    totalDistributableBaseUnits: totalDistributablePrizePool,
    winners,
    winnerUserIds,
    amounts,
    roundingDustBaseUnits: 0n,
    idempotencyKey: `escrow_settle:${input.competitionId}:${resultHash}`,
  };
}

export function computeAdminSelectedResultHash(input: {
  competitionId: string;
  scoringVersion: string;
  approvalBatchId: string;
  winnerUserIds: readonly string[];
  winners: readonly `0x${string}`[];
  amounts: readonly bigint[];
}): `0x${string}` {
  const canonical = input.winnerUserIds
    .map(
      (userId, i) =>
        `${i + 1}:${userId}:${input.winners[i].toLowerCase()}:${input.amounts[i].toString()}`
    )
    .join('|');
  return keccak256(
    toBytes(
      `cfl:settlement:v1:${input.competitionId}:${input.scoringVersion}:admin:${input.approvalBatchId}:${canonical}`
    )
  );
}

/**
 * Reconciles off-chain planned settlement against verified on-chain CompetitionSettled event data.
 */
export function reconcileSettlementAgainstOnChain(input: {
  planned: EscrowSettlementPlan;
  onChainResultHash: `0x${string}`;
  onChainTotalDistributed: bigint;
  onChainWinnerCount: number;
}): SettlementReconciliationResult {
  const discrepancies: string[] = [];
  if (input.onChainResultHash.toLowerCase() !== input.planned.resultHash.toLowerCase()) {
    discrepancies.push(
      `Result hash mismatch: expected ${input.planned.resultHash}, on-chain ${input.onChainResultHash}`
    );
  }
  if (input.onChainTotalDistributed !== input.planned.totalDistributableBaseUnits) {
    discrepancies.push(
      `Total distributed mismatch: expected ${input.planned.totalDistributableBaseUnits}, on-chain ${input.onChainTotalDistributed}`
    );
  }
  if (input.onChainWinnerCount !== input.planned.winners.length) {
    discrepancies.push(
      `Winner count mismatch: expected ${input.planned.winners.length}, on-chain ${input.onChainWinnerCount}`
    );
  }
  return { matches: discrepancies.length === 0, discrepancies };
}
