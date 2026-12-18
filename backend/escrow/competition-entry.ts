import 'server-only';

import { getSupabaseServiceClient } from '@backend/supabase/server';
import {
  assertRpcIsBaseSepolia,
  createBaseSepoliaEscrowReadClient,
  getConfiguredEscrowAddress,
  verifyEscrowTransactionOnChain,
  type VerifiedEscrowTxReceipt,
} from '@backend/escrow/client';
import { assertTestnetOnly } from '@/lib/config';
import {
  BASE_SEPOLIA_CHAIN_ID,
  BASE_SEPOLIA_USDC_ADDRESS,
  MIN_DEPOSIT_CONFIRMATIONS,
  USDC_DECIMALS,
} from '@/lib/custodial-usdc';
import { assertBaseSepoliaEscrowConfig, ERC20_METADATA_ABI } from '@/lib/escrow-abi';
import { BPS_DENOMINATOR, PLATFORM_FEE_BPS, validateFlexibleStakeAmount } from '@/lib/prize-pool';

export interface InAppCompetitionEntryPlan {
  chainId: typeof BASE_SEPOLIA_CHAIN_ID;
  escrowAddress: `0x${string}`;
  escrowCompetitionId?: bigint;
  userId: string;
  competitionId: string;
  stakeBaseUnits: bigint;
  minStakeBaseUnits: bigint;
  maxStakeBaseUnits: bigint;
  platformFeeBaseUnits: bigint;
  netParticipantPoolBaseUnits: bigint;
  idempotencyKey: string;
}

/**
 * Paid USDC competition entry remains fail-closed (disabled) until all required
 * integration checks, signing infrastructure, and explicit operator authorization pass.
 */
export function isPaidUsdcEntryEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PAID_USDC_ENTRIES_ENABLED === 'true';
}

/**
 * Verifies on Base Sepolia RPC that the deployed CompetitionEscrow contract actually holds
 * at least `minimumBaseUnits` of native Base Sepolia USDC.
 */
export async function verifyEscrowHoldsUsdc(
  escrowAddress: `0x${string}`,
  minimumBaseUnits: bigint,
  rpcUrl?: string
): Promise<{ ok: true; balanceBaseUnits: bigint } | { ok: false; error: string }> {
  try {
    assertTestnetOnly('CompetitionEscrow USDC balance check');
    const client = createBaseSepoliaEscrowReadClient(rpcUrl);
    await assertRpcIsBaseSepolia(client);
    const balanceBaseUnits = await client.readContract({
      address: BASE_SEPOLIA_USDC_ADDRESS,
      abi: ERC20_METADATA_ABI,
      functionName: 'balanceOf',
      args: [escrowAddress],
    });
    if (balanceBaseUnits < minimumBaseUnits) {
      return {
        ok: false,
        error: `CompetitionEscrow USDC balance (${balanceBaseUnits}) is below required minimum (${minimumBaseUnits}).`,
      };
    }
    return { ok: true, balanceBaseUnits };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unable to verify escrow USDC balance.' };
  }
}

/**
 * Atomically locks a 5-tier squad snapshot as a 'pending' paid entry and reserves the stake
 * (user_available -> user_reserved). Remains 'pending' until on-chain confirmation (>= 12 confs).
 */
export async function createPendingPaidCompetitionEntry(input: {
  userId: string;
  competitionId: string;
  stakeBaseUnits: bigint;
}): Promise<
  | {
      ok: true;
      entryId: string;
      squadId: string;
      stakeBaseUnits: string;
      escrowCompetitionId: string;
      alreadyExists: boolean;
    }
  | { ok: false; status: number; error: string }
> {
  try {
    assertTestnetOnly('Paid USDC competition entry');
    if (!isPaidUsdcEntryEnabled()) {
      return { ok: false, status: 503, error: 'Paid USDC competition entries are disabled.' };
    }
    if (input.stakeBaseUnits <= 0n || input.stakeBaseUnits > 1_000_000_000n) {
      return { ok: false, status: 400, error: 'Stake must be positive and within the 1,000 USDC pilot cap.' };
    }
    const service = getSupabaseServiceClient();
    const { data, error } = await (service.rpc as any)('create_pending_paid_competition_entry', {
      p_user_id: input.userId,
      p_competition_id: input.competitionId,
      p_stake_base_units: input.stakeBaseUnits.toString(),
    });
    if (error || !data) {
      return { ok: false, status: 409, error: error?.message ?? 'Unable to reserve paid competition entry.' };
    }
    return {
      ok: true,
      entryId: String(data.entryId),
      squadId: String(data.squadId),
      stakeBaseUnits: String(data.stakeBaseUnits),
      escrowCompetitionId: String(data.escrowCompetitionId),
      alreadyExists: Boolean(data.alreadyExists),
    };
  } catch (err) {
    return { ok: false, status: 500, error: err instanceof Error ? err.message : 'Unable to reserve paid competition entry.' };
  }
}

/**
 * Pure entry validator & fee breakdown builder connecting the user's in-app USDC balance
 * to CompetitionEscrow.sol (supports both fixed fee where min == max and flexible stakes).
 */
export function buildInAppCompetitionEntryPlan(input: {
  userId: string;
  competitionId: string;
  escrowCompetitionId?: bigint;
  stakeBaseUnits: bigint;
  minStakeBaseUnits: bigint;
  maxStakeBaseUnits: bigint;
  availableBalanceBaseUnits: bigint;
  escrowAddress?: `0x${string}` | null;
}): { ok: true; plan: InAppCompetitionEntryPlan } | { ok: false; error: string } {
  const escrowAddress = input.escrowAddress ?? getConfiguredEscrowAddress();
  if (!escrowAddress) {
    return {
      ok: false,
      error: 'CompetitionEscrow is not configured on Base Sepolia yet. Paid entries remain disabled.',
    };
  }

  try {
    assertBaseSepoliaEscrowConfig({
      chainId: BASE_SEPOLIA_CHAIN_ID,
      usdcAddress: BASE_SEPOLIA_USDC_ADDRESS,
      usdcDecimals: USDC_DECIMALS,
      escrowAddress,
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid Base Sepolia escrow config.' };
  }

  const stakeCheck = validateFlexibleStakeAmount({
    stakeBaseUnits: input.stakeBaseUnits,
    minStakeBaseUnits: input.minStakeBaseUnits,
    maxStakeBaseUnits: input.maxStakeBaseUnits,
    availableBalanceBaseUnits: input.availableBalanceBaseUnits,
  });
  if (!stakeCheck.valid) {
    return { ok: false, error: stakeCheck.reason ?? 'Invalid stake amount.' };
  }

  const platformFeeBaseUnits = (input.stakeBaseUnits * PLATFORM_FEE_BPS) / BPS_DENOMINATOR;
  const netParticipantPoolBaseUnits = input.stakeBaseUnits - platformFeeBaseUnits;

  return {
    ok: true,
    plan: {
      chainId: BASE_SEPOLIA_CHAIN_ID,
      escrowAddress,
      ...(input.escrowCompetitionId !== undefined ? { escrowCompetitionId: input.escrowCompetitionId } : {}),
      userId: input.userId,
      competitionId: input.competitionId,
      stakeBaseUnits: input.stakeBaseUnits,
      minStakeBaseUnits: input.minStakeBaseUnits,
      maxStakeBaseUnits: input.maxStakeBaseUnits,
      platformFeeBaseUnits,
      netParticipantPoolBaseUnits,
      idempotencyKey: `inapp_comp_entry:${input.competitionId}:${input.userId}`,
    },
  };
}

/**
 * Atomically reserves the user's available USDC (user_available -> user_reserved)
 * before broadcasting `enterCompetition` / `enterCompetitionWithStake` on Base Sepolia.
 */
export async function reserveInAppWalletCompetitionEntry(
  plan: InAppCompetitionEntryPlan
): Promise<{ ok: true; journalId: string } | { ok: false; error: string }> {
  try {
    const service = getSupabaseServiceClient();
    const { data, error } = await (service.rpc as any)('reserve_usdc_competition_entry', {
      p_user_id: plan.userId,
      p_competition_id: plan.competitionId,
      p_stake_base_units: plan.stakeBaseUnits.toString(),
      p_min_stake_base_units: plan.minStakeBaseUnits.toString(),
      p_max_stake_base_units: plan.maxStakeBaseUnits.toString(),
      p_idempotency_key: `${plan.idempotencyKey}:reserve`,
    });
    if (error) return { ok: false, error: error.message };
    return { ok: true, journalId: String(data) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unable to reserve competition stake.' };
  }
}

/** Both receipt paths must use the same event identity and atomic entry posting. */
export async function postVerifiedPaidEntry(service: ReturnType<typeof getSupabaseServiceClient>, input: {
  userId: string;
  competitionId: string;
  escrowCompetitionId: bigint;
  participant: string;
  squadId: bigint;
  stakeBaseUnits: bigint;
  escrowAddress: string;
  txHash: string;
  logIndex: number;
}): Promise<{ ok: true; journalId: string } | { ok: false; error: string }> {
  // The contract stores the 128 bits of the locked squad UUID in a uint256.
  if (input.squadId <= 0n || input.squadId >= (1n << 128n)) {
    return { ok: false, error: 'Invalid locked squad identifier.' };
  }
  const { data, error } = await (service.rpc as any)('confirm_verified_paid_entry', {
    p_user_id: input.userId,
    p_competition_id: input.competitionId,
    p_escrow_competition_id: input.escrowCompetitionId.toString(),
    p_participant: input.participant,
    p_squad_id: input.squadId.toString(16).padStart(32, '0'),
    p_stake_base_units: input.stakeBaseUnits.toString(),
    p_escrow_contract_address: input.escrowAddress,
    p_tx_hash: input.txHash,
    p_log_index: input.logIndex,
  });
  if (error || !data) return { ok: false, error: error?.message ?? 'Missing paid entry journal.' };
  return { ok: true, journalId: String(data) };
}

/**
 * Confirms an on-chain CompetitionEscrow entry in the double-entry ledger ONLY after verifying
 * the confirmed Base Sepolia transaction receipt (>= 12 confirmations) and `CompetitionEntered` event.
 * Debits `user_reserved`, credits 95% to `competition_entry_pool` and 5% to `platform_fee_treasury`
 * (using cumulative combined-gross fee accounting matching CompetitionEscrow.sol).
 */
export async function confirmInAppWalletCompetitionEntryToEscrow(
  plan: InAppCompetitionEntryPlan,
  confirmedTxHash: `0x${string}`,
  options?: {
    verifiedReceipt?: VerifiedEscrowTxReceipt;
    rpcUrl?: string;
    expectedParticipantAddress?: `0x${string}`;
    expectedSquadId?: bigint;
    serviceClient?: ReturnType<typeof getSupabaseServiceClient>;
  }
): Promise<{ ok: true; journalId: string } | { ok: false; error: string }> {
  try {
    const receipt =
      options?.verifiedReceipt ??
      (await verifyEscrowTransactionOnChain({
        escrowAddress: plan.escrowAddress,
        txHash: confirmedTxHash,
        rpcUrl: options?.rpcUrl,
        minConfirmations: MIN_DEPOSIT_CONFIRMATIONS,
      }));

    if (receipt.chainId !== undefined && receipt.chainId !== BASE_SEPOLIA_CHAIN_ID) {
      return {
        ok: false,
        error: `Escrow entry chainId mismatch: expected Base Sepolia (${BASE_SEPOLIA_CHAIN_ID}), got ${receipt.chainId}.`,
      };
    }

    if (
      receipt.contractAddress !== undefined &&
      receipt.contractAddress.toLowerCase() !== plan.escrowAddress.toLowerCase()
    ) {
      return {
        ok: false,
        error: `Escrow entry contract address mismatch: expected ${plan.escrowAddress}, got ${receipt.contractAddress}.`,
      };
    }

    if (receipt.status !== 'confirmed' || receipt.confirmations < MIN_DEPOSIT_CONFIRMATIONS) {
      return {
        ok: false,
        error: `Escrow entry tx is not confirmed (${receipt.status}, ${receipt.confirmations}/${MIN_DEPOSIT_CONFIRMATIONS} confirmations).`,
      };
    }

    const enteredEvent = receipt.events.find((e) => e.eventName === 'CompetitionEntered');
    if (!enteredEvent) {
      return {
        ok: false,
        error: `No CompetitionEntered event found from ${plan.escrowAddress} in ${confirmedTxHash}.`,
      };
    }

    if (plan.escrowCompetitionId !== undefined) {
      const onChainCompId = BigInt(enteredEvent.args.competitionId as bigint | number | string);
      if (onChainCompId !== plan.escrowCompetitionId) {
        return {
          ok: false,
          error: `On-chain CompetitionEntered competitionId (${onChainCompId}) does not match expected escrow competition (${plan.escrowCompetitionId}).`,
        };
      }
    }

    const onChainStake = BigInt(enteredEvent.args.entryFee as bigint | number | string);
    if (onChainStake !== plan.stakeBaseUnits) {
      return {
        ok: false,
        error: `On-chain CompetitionEntered stake (${onChainStake}) does not match reserved stake (${plan.stakeBaseUnits}).`,
      };
    }

    if (options?.expectedSquadId !== undefined) {
      const onChainSquadId = BigInt(enteredEvent.args.squadId as bigint | number | string);
      if (onChainSquadId !== options.expectedSquadId) {
        return {
          ok: false,
          error: `On-chain CompetitionEntered squadId (${onChainSquadId}) does not match expected squadId (${options.expectedSquadId}).`,
        };
      }
    }

    if (options?.expectedParticipantAddress) {
      const onChainParticipant = String(enteredEvent.args.participant ?? '').toLowerCase();
      if (onChainParticipant !== options.expectedParticipantAddress.toLowerCase()) {
        return {
          ok: false,
          error: `On-chain participant (${onChainParticipant}) does not match expected wallet (${options.expectedParticipantAddress}).`,
        };
      }
    }

    if (receipt.txHash.toLowerCase() !== confirmedTxHash.toLowerCase()) {
      return { ok: false, error: 'Escrow entry transaction hash mismatch.' };
    }
    return await postVerifiedPaidEntry(options?.serviceClient ?? getSupabaseServiceClient(), {
      userId: plan.userId,
      competitionId: plan.competitionId,
      escrowCompetitionId: BigInt(String(enteredEvent.args.competitionId)),
      participant: String(enteredEvent.args.participant),
      squadId: BigInt(String(enteredEvent.args.squadId)),
      stakeBaseUnits: onChainStake,
      escrowAddress: plan.escrowAddress,
      txHash: confirmedTxHash,
      logIndex: enteredEvent.logIndex,
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unable to confirm escrow entry.' };
  }
}

/**
 * Refunds 100% of a participant's entry stake back to `user_available` (including any 5% withheld fee)
 * on competition cancellation or failed on-chain broadcast.
 */
export async function refundInAppWalletCompetitionEntry(input: {
  userId: string;
  competitionId: string;
  stakeBaseUnits: bigint;
  alreadyInPool: boolean;
  txHash?: `0x${string}` | null;
}): Promise<{ ok: true; journalId: string } | { ok: false; error: string }> {
  try {
    const service = getSupabaseServiceClient();
    const { data, error } = await (service.rpc as any)('refund_usdc_competition_entry', {
      p_user_id: input.userId,
      p_competition_id: input.competitionId,
      p_stake_base_units: input.stakeBaseUnits.toString(),
      p_already_in_pool: input.alreadyInPool,
      p_tx_hash: input.txHash ?? null,
      p_idempotency_key: `inapp_comp_refund:${input.competitionId}:${input.userId}`,
    });
    if (error) return { ok: false, error: error.message };
    return { ok: true, journalId: String(data) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unable to refund competition entry.' };
  }
}
