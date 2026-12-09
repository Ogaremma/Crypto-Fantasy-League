import { keccak256, toBytes } from 'viem';
import {
  calculatePrizePoolAccounting,
  calculateTieAwarePayouts,
  type AdminPrizeContribution,
  type RankedParticipant,
} from '@/lib/prize-pool';

export interface EscrowSettlementInput {
  competitionId: string;
  scoringVersion: string;
  entryFeeUsdcBaseUnits: bigint;
  participants: ReadonlyArray<RankedParticipant & { walletAddress: `0x${string}` }>;
  adminContributions?: readonly AdminPrizeContribution[];
  /** Relative weights for top-50% positions; defaults to linear [W, W-1, ..., 1]. */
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
 * - 5% platform fee on accepted participant entry pool ONLY.
 * - 0% platform fee on verified on-chain admin prize contributions.
 * - Top 50% winner cap (`max(1, floor(N / 2))`) with equal tie-splitting across tied positions,
 *   including ties spanning the 50% cutoff boundary.
 * - Integer-division rounding dust (< winners.length) tracked transparently.
 */
export function buildEscrowSettlementPlan(input: EscrowSettlementInput): EscrowSettlementPlan {
  const n = input.participants.length;
  if (n === 0) {
    throw new Error('Cannot build settlement plan for zero participants.');
  }

  const accounting = calculatePrizePoolAccounting({
    acceptedParticipantCount: n,
    entryFeeUsdcBaseUnits: input.entryFeeUsdcBaseUnits,
    adminContributions: input.adminContributions,
  });

  const baseWinnerCap = n <= 1 ? 1 : Math.floor(n / 2);
  const weights =
    input.positionWeights && input.positionWeights.length === baseWinnerCap
      ? input.positionWeights
      : Array.from({ length: baseWinnerCap }, (_, i) => baseWinnerCap - i);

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
    amounts,
    roundingDustBaseUnits: tieResult.undistributedDust,
    idempotencyKey: `escrow_settle:${input.competitionId}:${resultHash}`,
  };
}

export interface SettlementReconciliationResult {
  matches: boolean;
  discrepancies: string[];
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
