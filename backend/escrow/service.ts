import 'server-only';

import { getAddress, isAddress } from 'viem';
import { getSupabaseServiceClient } from '@backend/supabase/server';
import { postVerifiedPaidEntry } from '@backend/escrow/competition-entry';
import {
  getConfiguredEscrowAddress,
  readCompetitionOnChain,
  verifyEscrowTransactionOnChain,
  type VerifiedEscrowTxReceipt,
} from '@backend/escrow/client';
import {
  buildAdminSelectedSettlementPlan,
  reconcileSettlementAgainstOnChain,
  type EscrowSettlementPlan,
} from '@backend/escrow/settlement';
import {
  loadLatestApprovedWinners,
  loadSettlementFundingSnapshot,
} from '@backend/escrow/winner-selection';
import { BASE_SEPOLIA_CHAIN_ID, BASE_SEPOLIA_USDC_ADDRESS, MIN_DEPOSIT_CONFIRMATIONS } from '@/lib/custodial-usdc';
import { BPS_DENOMINATOR, PLATFORM_FEE_BPS } from '@/lib/prize-pool';
import { assertTestnetOnly } from '@/lib/config';
import { safeParseBigInt } from '@/lib/formatters';

const TX_HASH_REGEX = /^0x[a-fA-F0-9]{64}$/;

/**
 * Formats integer USDC base units (6 decimals) to a fixed decimal string (e.g. 100_000_000n -> "100.000000")
 * without floating-point precision loss for NUMERIC(12, 6) columns like `admin_prize_pool`.
 */
function baseUnitsToUsdcDecimalString(baseUnits: bigint): string {
  const negative = baseUnits < 0n;
  const abs = negative ? -baseUnits : baseUnits;
  const whole = abs / 1_000_000n;
  const frac = (abs % 1_000_000n).toString().padStart(6, '0');
  return `${negative ? '-' : ''}${whole.toString()}.${frac}`;
}

/**
 * Parses a decimal USDC string (e.g. "10.5" from NUMERIC(12, 6)) to integer base units.
 */
function decimalUsdcToBaseUnits(value: string | number | null | undefined): bigint {
  if (value === null || value === undefined) return 0n;
  const raw = String(value).trim();
  const m = /^(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!m) return 0n;
  const whole = BigInt(m[1]);
  const frac = BigInt((m[2] ?? '').slice(0, 6).padEnd(6, '0'));
  return whole * 1_000_000n + frac;
}

type ServiceClient = ReturnType<typeof getSupabaseServiceClient>;

/**
 * Resolves the custodial wallet owner for a verified on-chain address. Never trusts the caller:
 * the DB wallet record is the authority for which application user should receive funds.
 */
async function resolveWalletUserIdByAddress(
  service: ServiceClient,
  address: string
): Promise<string | null> {
  try {
    const { data, error } = await service
      .from('wallet_accounts')
      .select('user_id, chain_id, status')
      .ilike('address', address.toLowerCase())
      .maybeSingle();
    if (error || data?.chain_id !== BASE_SEPOLIA_CHAIN_ID || data.status !== 'ready') return null;
    return data.user_id;
  } catch {
    return null;
  }
}

/**
 * Resolves the user who made a verified admin contribution for a competition. Prefers the recorded
 * contribution ownership, then falls back to the verified wallet address. Returns null when the
 * original contributor cannot be determined so callers can fail closed instead of misattributing.
 */
async function resolveAdminContributionUserId(
  service: ServiceClient,
  competitionId: string,
  adminAddress: string
): Promise<string | null> {
  try {
    const { data } = await (service.from('competition_admin_contributions' as any) as any)
      .select('admin_user_id')
      .eq('competition_id', competitionId)
      .ilike('admin_wallet_address', adminAddress.toLowerCase())
      .eq('verification_status', 'verified_onchain')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    const recorded = (data as { admin_user_id?: string } | null)?.admin_user_id;
    if (recorded) return recorded;
  } catch {
    // Fall through to wallet resolution.
  }
  return resolveWalletUserIdByAddress(service, adminAddress);
}

export interface EscrowVerificationDeps {
  verifyTx?: typeof verifyEscrowTransactionOnChain;
  readCompetition?: typeof readCompetitionOnChain;
  getEscrowAddress?: () => `0x${string}` | undefined;
  serviceClient?: ReturnType<typeof getSupabaseServiceClient>;
}

function assertValidTxHash(txHash: string): `0x${string}` {
  const trimmed = txHash.trim();
  if (!TX_HASH_REGEX.test(trimmed)) {
    throw new Error('Invalid Base Sepolia transaction hash (expected 0x + 64 hex characters).');
  }
  return trimmed.toLowerCase() as `0x${string}`;
}

function resolveEscrowOrFail(deps?: EscrowVerificationDeps): `0x${string}` {
  assertTestnetOnly('Base Sepolia CompetitionEscrow verification');
  const addr = deps?.getEscrowAddress ? deps.getEscrowAddress() : getConfiguredEscrowAddress();
  if (!addr || !isAddress(addr)) {
    throw new Error(
      'CompetitionEscrow is not configured on Base Sepolia yet (set COMPETITION_ESCROW_ADDRESS after approved deployment).'
    );
  }
  if (addr.toLowerCase() === '0x0000000000000000000000000000000000000000') {
    throw new Error('CompetitionEscrow contract address cannot be the zero address.');
  }
  return getAddress(addr);
}

async function requireConfirmedEscrowReceipt(
  escrowAddress: `0x${string}`,
  txHash: `0x${string}`,
  deps?: EscrowVerificationDeps
): Promise<VerifiedEscrowTxReceipt> {
  const verify = deps?.verifyTx ?? verifyEscrowTransactionOnChain;
  const receipt = await verify({
    escrowAddress,
    txHash,
    minConfirmations: MIN_DEPOSIT_CONFIRMATIONS,
  });
  if (receipt.txHash.toLowerCase() !== txHash.toLowerCase()) throw new Error('Escrow receipt hash mismatch.');
  if (receipt.chainId !== undefined && receipt.chainId !== BASE_SEPOLIA_CHAIN_ID) {
    throw new Error(
      `Receipt chainId mismatch: expected Base Sepolia (${BASE_SEPOLIA_CHAIN_ID}), got ${receipt.chainId}.`
    );
  }
  if (
    receipt.contractAddress !== undefined &&
    receipt.contractAddress.toLowerCase() !== escrowAddress.toLowerCase()
  ) {
    throw new Error(
      `Receipt contract address mismatch: expected ${escrowAddress}, got ${receipt.contractAddress}.`
    );
  }
  if (receipt.status === 'not_found') {
    throw new Error('Transaction not found on Base Sepolia (chainId 84532).');
  }
  if (receipt.status === 'reverted') {
    throw new Error('Transaction reverted on Base Sepolia; database state was NOT updated.');
  }
  if (receipt.status !== 'confirmed' || receipt.confirmations < MIN_DEPOSIT_CONFIRMATIONS) {
    throw new Error(
      `Transaction has ${receipt.confirmations}/${MIN_DEPOSIT_CONFIRMATIONS} confirmations on Base Sepolia. Wait for finality before confirming.`
    );
  }
  return receipt;
}

/**
 * Recomputes competition gross funding, 5% platform fee, and 95% net prize pool in exact
 * integer base units (matching CompetitionEscrow.sol) from verified on-chain admin contributions
 * and confirmed participant entry stakes.
 */
async function refreshCompetitionPoolAccounting(
  service: ReturnType<typeof getSupabaseServiceClient>,
  competitionId: string,
  escrowCompetitionId?: string | number | null
): Promise<{
  participantGrossBaseUnits: bigint;
  totalAdminGrossBaseUnits: bigint;
  platformFeeBaseUnits: bigint;
  netPrizePoolBaseUnits: bigint;
}> {
  const [funding, stakes] = await Promise.all([
    (service.from('competition_admin_contributions' as any) as any)
      .select('amount_base_units', { count: 'exact' })
      .eq('competition_id', competitionId)
      .eq('verification_status', 'verified_onchain'),
    service
      .from('entries')
      .select('entry_stake', { count: 'exact' })
      .eq('competition_id', competitionId)
      .eq('status', 'confirmed'),
  ]);

  if (funding.error || stakes.error || !funding.data || !stakes.data ||
      funding.count !== funding.data.length || stakes.count !== stakes.data.length) {
    throw new Error('Incomplete competition funding records. Retry reconciliation.');
  }
  function exactUnits(value: unknown): bigint {
    if ((typeof value === 'number' && !Number.isSafeInteger(value)) || !/^\d+$/.test(String(value))) {
      throw new Error('Invalid or imprecise funding amount.');
    }
    return BigInt(String(value));
  }
  const totalAdminGrossBaseUnits = funding.data.reduce((sum: bigint, row: { amount_base_units: unknown }) =>
    sum + exactUnits(row.amount_base_units), 0n);
  const participantGrossBaseUnits = stakes.data.reduce((sum, row) => sum + exactUnits(row.entry_stake), 0n);

  const combinedGrossBaseUnits = participantGrossBaseUnits + totalAdminGrossBaseUnits;
  const platformFeeBaseUnits = (combinedGrossBaseUnits * PLATFORM_FEE_BPS) / BPS_DENOMINATOR;
  const netPrizePoolBaseUnits = combinedGrossBaseUnits - platformFeeBaseUnits;

  const updatePayload: Record<string, unknown> = {
    gross_entry_pool: participantGrossBaseUnits.toString(),
    admin_prize_pool: baseUnitsToUsdcDecimalString(totalAdminGrossBaseUnits),
    platform_fee: platformFeeBaseUnits.toString(),
    prize_pool: netPrizePoolBaseUnits.toString(),
    updated_at: new Date().toISOString(),
  };
  if (escrowCompetitionId !== undefined && escrowCompetitionId !== null) {
    updatePayload.escrow_competition_id = String(escrowCompetitionId);
  }

  const { error: updateError } = await service
    .from('competitions')
    .update(updatePayload as never)
    .eq('id', competitionId);
  if (updateError) throw new Error('Failed to persist competition pool totals. Retry reconciliation.');

  return {
    participantGrossBaseUnits,
    totalAdminGrossBaseUnits,
    platformFeeBaseUnits,
    netPrizePoolBaseUnits,
  };
}

/**
 * Verifies a confirmed Base Sepolia `CompetitionCreated` transaction and idempotently links
 * `competitions.escrow_competition_id` and `escrow_transactions`.
 */
export async function verifyAndLinkEscrowCompetition(
  input: {
    competitionId: string;
    txHash: string;
    actorUserId: string;
  },
  deps?: EscrowVerificationDeps
): Promise<
  | { ok: true; escrowCompetitionId: bigint; blockNumber: bigint; confirmations: number }
  | { ok: false; error: string }
> {
  try {
    const escrowAddress = resolveEscrowOrFail(deps);
    const txHash = assertValidTxHash(input.txHash);
    const receipt = await requireConfirmedEscrowReceipt(escrowAddress, txHash, deps);

    const createdEvent = receipt.events.find((e) => e.eventName === 'CompetitionCreated');
    if (!createdEvent) {
      return {
        ok: false,
        error: `No CompetitionCreated event emitted by ${escrowAddress} in transaction ${txHash}.`,
      };
    }

    const escrowCompetitionId = BigInt(createdEvent.args.competitionId as bigint | number | string);
    if (escrowCompetitionId <= 0n) {
      return { ok: false, error: 'Decoded escrow competitionId is invalid.' };
    }

    const service = deps?.serviceClient ?? getSupabaseServiceClient();

    const { data: compRow, error: loadErr } = await service
      .from('competitions')
      .select('id, status, entry_fee, min_entry_stake, max_entry_stake, escrow_competition_id')
      .eq('id', input.competitionId)
      .maybeSingle();

    if (loadErr || !compRow) {
      return { ok: false, error: loadErr?.message || 'Competition not found.' };
    }

    const comp = compRow as unknown as {
      id: string;
      status: string;
      entry_fee: number | string;
      min_entry_stake?: number | string | null;
      max_entry_stake?: number | string | null;
      escrow_competition_id?: number | string | null;
    };

    if (comp.escrow_competition_id && BigInt(comp.escrow_competition_id) !== escrowCompetitionId) {
      return {
        ok: false,
        error: `Competition is already linked to on-chain escrow #${comp.escrow_competition_id}; refusing to overwrite with #${escrowCompetitionId}.`,
      };
    }

    if (createdEvent.args.entryFee !== undefined) {
      const onChainEntryFee = BigInt(createdEvent.args.entryFee as bigint | number | string);
      const minStakeBase = decimalUsdcToBaseUnits(comp.min_entry_stake);
      const maxStakeBase = decimalUsdcToBaseUnits(comp.max_entry_stake);
      const expectedEntryFee =
        maxStakeBase > minStakeBase && minStakeBase > 0n
          ? minStakeBase
          : safeParseBigInt(comp.entry_fee);
      if (onChainEntryFee !== expectedEntryFee) {
        return {
          ok: false,
          error: `On-chain CompetitionCreated entryFee (${onChainEntryFee}) does not match DB competition entry fee (${expectedEntryFee}).`,
        };
      }
    }

    const { error: compErr } = await service
      .from('competitions')
      .update({
        escrow_competition_id: escrowCompetitionId.toString(),
        updated_at: new Date().toISOString(),
      } as never)
      .eq('id', input.competitionId);
    if (compErr) {
      return { ok: false, error: `Failed to link escrow competition ID: ${compErr.message}` };
    }

    const { error: txErr } = await (service.from('escrow_transactions' as any) as any).upsert(
      {
        competition_id: input.competitionId,
        user_id: input.actorUserId,
        tx_type: 'create_competition',
        chain_id: BASE_SEPOLIA_CHAIN_ID,
        contract_address: escrowAddress.toLowerCase(),
        tx_hash: txHash,
        status: 'confirmed',
        block_number: receipt.blockNumber ? Number(receipt.blockNumber) : null,
        confirmations: receipt.confirmations,
        idempotency_key: `escrow_create:${input.competitionId}:${txHash}`,
        payload: {
          escrowCompetitionId: escrowCompetitionId.toString(),
          logIndex: createdEvent.logIndex,
        },
        confirmed_at: new Date().toISOString(),
      },
      { onConflict: 'idempotency_key', ignoreDuplicates: true }
    );
    if (txErr) {
      return { ok: false, error: `Linked competition but failed to log escrow transaction: ${txErr.message}` };
    }

    return {
      ok: true,
      escrowCompetitionId,
      blockNumber: receipt.blockNumber ?? 0n,
      confirmations: receipt.confirmations,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unable to verify escrow competition creation.' };
  }
}

/**
 * Verifies a confirmed Base Sepolia `AdminPrizeContributed` transaction (>= 12 confirmations),
 * records it in the double-entry USDC ledger (5% combined-gross fee policy), inserts into
 * `competition_admin_contributions`, and refreshes the competition's verified admin prize pool.
 *
 * Never trusts client-supplied amounts or addresses; reads them strictly from the verified on-chain log.
 */
export async function verifyAndRecordAdminPrizeFunding(
  input: {
    competitionId: string;
    txHash: string;
    adminUserId: string;
  },
  deps?: EscrowVerificationDeps
): Promise<
  | {
      ok: true;
      amountBaseUnits: bigint;
      adminWalletAddress: `0x${string}`;
      escrowCompetitionId: bigint;
      confirmations: number;
      journalId: string | null;
    }
  | { ok: false; error: string }
> {
  try {
    const escrowAddress = resolveEscrowOrFail(deps);
    const txHash = assertValidTxHash(input.txHash);
    const receipt = await requireConfirmedEscrowReceipt(escrowAddress, txHash, deps);

    const fundEvents = receipt.events.filter((e) => e.eventName === 'AdminPrizeContributed');
    if (fundEvents.length === 0) {
      return {
        ok: false,
        error: `No AdminPrizeContributed event emitted by ${escrowAddress} in transaction ${txHash}.`,
      };
    }

    const service = deps?.serviceClient ?? getSupabaseServiceClient();
    const { data: compRow, error: compLoadErr } = await service
      .from('competitions')
      .select('id, status, entry_fee, current_participants, escrow_competition_id, admin_prize_pool')
      .eq('id', input.competitionId)
      .maybeSingle();

    if (compLoadErr || !compRow) {
      return { ok: false, error: compLoadErr?.message || 'Competition not found.' };
    }
    const comp = compRow as unknown as {
      id: string;
      status: string;
      entry_fee: number | string;
      current_participants: number;
      escrow_competition_id?: number | string | null;
      admin_prize_pool?: number | string | null;
    };

    if (comp.status === 'settled' || comp.status === 'cancelled') {
      return { ok: false, error: `Cannot record admin funding for a ${comp.status} competition.` };
    }

    if (!comp.escrow_competition_id) {
      return {
        ok: false,
        error: 'Link this competition to its verified on-chain CompetitionCreated tx before recording admin prize funding.',
      };
    }
    const linkedEscrowCompId = BigInt(comp.escrow_competition_id);

    const ev = fundEvents.find(
      (e) => BigInt(e.args.competitionId as bigint | number | string) === linkedEscrowCompId
    );
    if (!ev) {
      return {
        ok: false,
        error: `No AdminPrizeContributed event matching linked escrow_competition_id (${linkedEscrowCompId}) in transaction ${txHash}.`,
      };
    }

    const escrowCompId = BigInt(ev.args.competitionId as bigint | number | string);
    const adminWalletRaw = String(ev.args.administrator ?? '');
    const amountBaseUnits = BigInt(ev.args.amount as bigint | number | string);

    if (!isAddress(adminWalletRaw) || amountBaseUnits <= 0n) {
      return { ok: false, error: 'Decoded AdminPrizeContributed event has invalid administrator or amount.' };
    }

    const adminWalletAddress = getAddress(adminWalletRaw);
    // The reviewer may differ from the funder. Refunds follow the actual contributor.
    const resolvedAdminUserId = await resolveWalletUserIdByAddress(service, adminWalletAddress);
    if (!resolvedAdminUserId) return { ok: false, error: 'No ready Base Sepolia wallet is bound to the contributor.' };
    if (!receipt.blockNumber || !Number.isSafeInteger(Number(receipt.blockNumber)) ||
        !Number.isSafeInteger(ev.logIndex) || ev.logIndex < 0) {
      return { ok: false, error: 'Incomplete funding receipt.' };
    }
    const idempotencyKey = `admin_fund:${BASE_SEPOLIA_CHAIN_ID}:${txHash}:${ev.logIndex}`;

    let journalId: string | null = null;
    const { data: rpcJournalId, error: rpcErr } = await (service.rpc as any)(
      'record_usdc_admin_prize_contribution',
      {
        p_admin_user_id: resolvedAdminUserId,
        p_competition_id: input.competitionId,
        p_gross_amount_base_units: amountBaseUnits.toString(),
        p_admin_wallet_address: adminWalletAddress,
        p_escrow_contract_address: escrowAddress,
        p_tx_hash: txHash,
        p_idempotency_key: idempotencyKey,
      }
    );
    if (rpcErr) {
      return { ok: false, error: `Ledger accounting failed: ${rpcErr.message}` };
    }
    if (!rpcJournalId) return { ok: false, error: 'Funding journal missing. Reconcile before retrying.' };
    journalId = String(rpcJournalId);

    const { error: contribErr } = await (service.from('competition_admin_contributions' as any) as any).upsert(
      {
        competition_id: input.competitionId,
        escrow_competition_id: escrowCompId.toString(),
        admin_user_id: resolvedAdminUserId,
        admin_wallet_address: adminWalletAddress.toLowerCase(),
        contract_address: escrowAddress.toLowerCase(),
        chain_id: BASE_SEPOLIA_CHAIN_ID,
        tx_hash: txHash,
        log_index: ev.logIndex,
        block_number: Number(receipt.blockNumber),
        confirmations: receipt.confirmations,
        amount_base_units: amountBaseUnits.toString(),
        verification_status: 'verified_onchain',
        journal_entry_id: journalId,
      },
      { onConflict: 'chain_id,tx_hash,log_index', ignoreDuplicates: true }
    );
    if (contribErr) {
      return { ok: false, error: `Recorded ledger entry but failed to persist contribution record: ${contribErr.message}` };
    }

    await refreshCompetitionPoolAccounting(
      service,
      input.competitionId,
      comp.escrow_competition_id
    );

    return {
      ok: true,
      amountBaseUnits,
      adminWalletAddress,
      escrowCompetitionId: escrowCompId,
      confirmations: receipt.confirmations,
      journalId,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unable to verify admin prize funding.' };
  }
}

/**
 * Builds the deterministic on-chain settlement payload (winners, payouts, cutoffTieCount, resultHash)
 * for a completed competition using real persisted `competition_scores` and verified funding.
 */
export async function prepareEscrowSettlementForCompetition(
  competitionId: string,
  deps?: EscrowVerificationDeps
): Promise<{ ok: true; plan: EscrowSettlementPlan; escrowCompetitionId: bigint | null } | { ok: false; error: string }> {
  try {
    const service = deps?.serviceClient ?? getSupabaseServiceClient();
    const { data: compRow, error: compErr } = await service
      .from('competitions')
      .select('*')
      .eq('id', competitionId)
      .maybeSingle();

    if (compErr || !compRow) {
      return { ok: false, error: compErr?.message || 'Competition not found.' };
    }
    const comp = compRow as unknown as {
      id: string;
      status: string;
      scoring_version?: string | null;
      entry_fee: number | string;
      current_participants: number;
      escrow_competition_id?: number | string | null;
      winner_selection_mode?: string | null;
    };

    if (comp.status !== 'completed') {
      return { ok: false, error: `Competition must be in 'completed' status before settlement (current: ${comp.status}).` };
    }

    if (comp.winner_selection_mode !== 'admin_selected') {
      return { ok: false, error: 'Explicit administrator approval is required for settlement.' };
    }
    const approvals = await loadLatestApprovedWinners(service, competitionId);
    if (!approvals.ok) return approvals;
    const funding = await loadSettlementFundingSnapshot(service, competitionId);
    if (!funding.ok) return funding;
    const { snapshot } = funding;
    const selected = approvals.winners.map((w, i) => {
      if (w.rank !== i + 1 || snapshot.rankedUserIds[i] !== w.userId ||
          snapshot.walletByUser.get(w.userId) !== w.winnerAddress) {
        throw new Error('Approved rank or wallet no longer matches finalized results.');
      }
      return { userId: w.userId, walletAddress: w.winnerAddress, amountBaseUnits: w.amountBaseUnits };
    });
    const plan = buildAdminSelectedSettlementPlan({
      competitionId, ...snapshot, approvalBatchId: approvals.batchId, selected,
    });
    if (!comp.escrow_competition_id) return { ok: false, error: 'Link the escrow competition before settlement.' };
    const { error: sealError } = await (service.rpc as any)('seal_competition_winner_approvals', {
      p_competition_id: competitionId, p_batch_id: approvals.batchId, p_result_hash: plan.resultHash,
    });
    if (sealError) return { ok: false, error: sealError.message };

    return {
      ok: true,
      plan,
      escrowCompetitionId: comp.escrow_competition_id ? BigInt(comp.escrow_competition_id) : null,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unable to prepare settlement plan.' };
  }
}

/**
 * Verifies a confirmed Base Sepolia `CompetitionSettled` transaction (>= 12 confirmations)
 * against the deterministic expected settlement plan before updating DB state to `settled`.
 */
export async function verifyAndConfirmEscrowSettlement(
  input: {
    competitionId: string;
    txHash: string;
    actorUserId: string;
  },
  deps?: EscrowVerificationDeps
): Promise<
  | {
      ok: true;
      resultHash: `0x${string}`;
      winnerCount: number;
      totalDistributedBaseUnits: bigint;
      confirmations: number;
    }
  | { ok: false; error: string }
> {
  try {
    const escrowAddress = resolveEscrowOrFail(deps);
    const txHash = assertValidTxHash(input.txHash);
    const receipt = await requireConfirmedEscrowReceipt(escrowAddress, txHash, deps);

    const settledEvent = receipt.events.find((e) => e.eventName === 'CompetitionSettled');
    if (!settledEvent) {
      return {
        ok: false,
        error: `No CompetitionSettled event emitted by ${escrowAddress} in transaction ${txHash}.`,
      };
    }

    const planRes = await prepareEscrowSettlementForCompetition(input.competitionId, deps);
    if (!planRes.ok) {
      return planRes;
    }
    const { plan, escrowCompetitionId: linkedEscrowCompId } = planRes;

    const onChainCompetitionId = BigInt(settledEvent.args.competitionId as bigint | number | string);
    if (linkedEscrowCompId === null) {
      return {
        ok: false,
        error: 'Link this competition to its verified on-chain CompetitionCreated tx before confirming settlement.',
      };
    }
    if (onChainCompetitionId !== linkedEscrowCompId) {
      return {
        ok: false,
        error: `On-chain CompetitionSettled competitionId (${onChainCompetitionId}) does not match linked escrow_competition_id (${linkedEscrowCompId}).`,
      };
    }

    const onChainWinnerCount = BigInt(settledEvent.args.winnerCount as bigint | number | string);
    const onChainTotalDistributed = BigInt(settledEvent.args.totalDistributed as bigint | number | string);
    const onChainResultHash = String(settledEvent.args.resultHash ?? '') as `0x${string}`;

    const reconciliation = reconcileSettlementAgainstOnChain({
      planned: plan,
      onChainResultHash,
      onChainTotalDistributed,
      onChainWinnerCount: Number(onChainWinnerCount),
    });
    if (!reconciliation.matches) {
      return {
        ok: false,
        error: `On-chain CompetitionSettled event failed reconciliation: ${reconciliation.discrepancies.join('; ')}`,
      };
    }

    // A matching aggregate alone cannot prove the approved recipients were paid.
    const allocatedEvents = receipt.events.filter(
      (e) =>
        e.eventName === 'PrizeAllocated' &&
        BigInt(e.args.competitionId as bigint | number | string) === onChainCompetitionId
    );
    {
      if (allocatedEvents.length !== plan.winners.length) {
        return {
          ok: false,
          error: `PrizeAllocated event count (${allocatedEvents.length}) does not match planned winner count (${plan.winners.length}).`,
        };
      }
      const allocatedByWinner = new Map<string, bigint>();
      for (const ev of allocatedEvents) {
        const w = String(ev.args.winner ?? '').toLowerCase();
        const amt = BigInt(ev.args.amount as bigint | number | string);
        allocatedByWinner.set(w, (allocatedByWinner.get(w) ?? 0n) + amt);
      }
      for (let i = 0; i < plan.winners.length; i++) {
        const expectedWinner = plan.winners[i].toLowerCase();
        const expectedPayout = plan.amounts[i] + (i === 0 ? plan.roundingDustBaseUnits : 0n);
        const actualPayout = allocatedByWinner.get(expectedWinner);
        if (actualPayout !== expectedPayout) {
          return {
            ok: false,
            error: `PrizeAllocated mismatch for ${plan.winners[i]}: expected ${expectedPayout}, on-chain ${actualPayout ?? 0n}.`,
          };
        }
      }
    }

    const service = deps?.serviceClient ?? getSupabaseServiceClient();

    const { error: settleUpsertErr } = await (service.from('competition_settlements' as any) as any).upsert(
      {
        competition_id: input.competitionId,
        escrow_competition_id: Number(onChainCompetitionId),
        result_hash: onChainResultHash,
        scoring_version: plan.scoringVersion,
        winner_count: plan.winners.length,
        cutoff_tie_count: plan.cutoffTieCount,
        total_distributed_base_units: plan.totalDistributableBaseUnits.toString(),
        platform_fee_base_units: plan.platformFeeBaseUnits.toString(),
        status: 'confirmed',
        settlement_tx_hash: txHash,
        confirmed_at: new Date().toISOString(),
      },
      { onConflict: 'competition_id' }
    );
    if (settleUpsertErr) {
      return { ok: false, error: `Failed to persist competition_settlements: ${settleUpsertErr.message}` };
    }

    // Record claimable winner payouts idempotently (including rounding dust on winners[0] to match CompetitionEscrow.sol:457)
    for (let i = 0; i < plan.winners.length; i++) {
      const winnerAddr = plan.winners[i];
      const payout = plan.amounts[i] + (i === 0 ? plan.roundingDustBaseUnits : 0n);
      const userId = plan.winnerUserIds[i];
      if (!userId || payout <= 0n) continue;

      const { error: claimError } = await (service.from('competition_prize_claims' as any) as any).upsert(
        {
          competition_id: input.competitionId,
          user_id: userId,
          winner_address: winnerAddr.toLowerCase(),
          amount_base_units: payout.toString(),
          status: 'claimable',
        },
        { onConflict: 'competition_id,user_id', ignoreDuplicates: true }
      );
      if (claimError) return { ok: false, error: claimError.message };
    }

    const { error: receiptError } = await (service.from('escrow_transactions' as any) as any).upsert(
      {
        competition_id: input.competitionId,
        user_id: input.actorUserId,
        tx_type: 'settle',
        chain_id: BASE_SEPOLIA_CHAIN_ID,
        contract_address: escrowAddress.toLowerCase(),
        tx_hash: txHash,
        status: 'confirmed',
        block_number: receipt.blockNumber ? Number(receipt.blockNumber) : null,
        confirmations: receipt.confirmations,
        idempotency_key: `escrow_settle:${input.competitionId}:${txHash}`,
        payload: {
          escrowCompetitionId: onChainCompetitionId.toString(),
          resultHash: onChainResultHash,
          totalDistributedBaseUnits: onChainTotalDistributed.toString(),
          winnerCount: Number(onChainWinnerCount),
        },
        confirmed_at: new Date().toISOString(),
      },
      { onConflict: 'idempotency_key', ignoreDuplicates: true }
    );

    if (receiptError) return { ok: false, error: receiptError.message };
    const { error: statusError } = await service
      .from('competitions')
      .update({
        status: 'settled',
        is_settled: true,
        platform_fee: plan.platformFeeBaseUnits.toString(),
        prize_pool: plan.totalDistributableBaseUnits.toString(),
        updated_at: new Date().toISOString(),
      } as never)
      .eq('id', input.competitionId);
    if (statusError) return { ok: false, error: statusError.message };

    return {
      ok: true,
      resultHash: onChainResultHash,
      winnerCount: plan.winners.length,
      totalDistributedBaseUnits: onChainTotalDistributed,
      confirmations: receipt.confirmations,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unable to verify escrow settlement.' };
  }
}

/**
 * Verifies a confirmed Base Sepolia `CompetitionEntered` transaction (>= 12 confirmations)
 * against the deployed CompetitionEscrow contract, linked escrow_competition_id, and user wallet,
 * and records it in `escrow_transactions` and (for paid entries) the double-entry ledger.
 */
export async function verifyAndRecordParticipantEscrowEntry(
  input: {
    competitionId: string;
    txHash: string;
    participantUserId: string;
    expectedStakeBaseUnits?: bigint;
  },
  deps?: EscrowVerificationDeps
): Promise<
  | {
      ok: true;
      escrowCompetitionId: bigint;
      participantAddress: `0x${string}`;
      squadId: bigint;
      entryFeeBaseUnits: bigint;
      platformFeeDeltaBaseUnits: bigint;
      confirmations: number;
    }
  | { ok: false; error: string }
> {
  try {
    const escrowAddress = resolveEscrowOrFail(deps);
    const txHash = assertValidTxHash(input.txHash);
    const receipt = await requireConfirmedEscrowReceipt(escrowAddress, txHash, deps);

    const enteredEvents = receipt.events.filter((e) => e.eventName === 'CompetitionEntered');
    if (enteredEvents.length === 0) {
      return {
        ok: false,
        error: `No CompetitionEntered event emitted by ${escrowAddress} in transaction ${txHash}.`,
      };
    }

    const service = deps?.serviceClient ?? getSupabaseServiceClient();
    const { data: compRow, error: compErr } = await service
      .from('competitions')
      .select('id, status, entry_fee, current_participants, escrow_competition_id')
      .eq('id', input.competitionId)
      .maybeSingle();

    if (compErr || !compRow) {
      return { ok: false, error: compErr?.message || 'Competition not found.' };
    }
    const comp = compRow as unknown as {
      id: string;
      status: string;
      entry_fee: number | string;
      current_participants: number;
      escrow_competition_id?: number | string | null;
    };
    if (!comp.escrow_competition_id) {
      return {
        ok: false,
        error: 'Link this competition to its verified on-chain CompetitionCreated tx before verifying participant entries.',
      };
    }
    const linkedEscrowCompId = BigInt(comp.escrow_competition_id);

    const ev = enteredEvents.find(
      (e) => BigInt(e.args.competitionId as bigint | number | string) === linkedEscrowCompId
    );
    if (!ev) {
      return {
        ok: false,
        error: `No CompetitionEntered event matching linked escrow_competition_id (${linkedEscrowCompId}) in transaction ${txHash}.`,
      };
    }

    const participantRaw = String(ev.args.participant ?? '');
    if (!isAddress(participantRaw)) {
      return { ok: false, error: 'Decoded CompetitionEntered participant address is invalid.' };
    }
    const participantAddress = getAddress(participantRaw);
    const squadId = BigInt(ev.args.squadId as bigint | number | string);
    const entryFeeBaseUnits = BigInt(ev.args.entryFee as bigint | number | string);
    const platformFeeDeltaBaseUnits = BigInt(ev.args.platformFee as bigint | number | string);

    if (input.expectedStakeBaseUnits !== undefined && entryFeeBaseUnits !== input.expectedStakeBaseUnits) {
      return {
        ok: false,
        error: `On-chain CompetitionEntered stake (${entryFeeBaseUnits}) does not match expected stake (${input.expectedStakeBaseUnits}).`,
      };
    }

    const { data: walletRow } = await service
      .from('wallet_accounts')
      .select('address')
      .eq('user_id', input.participantUserId)
      .maybeSingle();

    const boundAddr = (walletRow as { address?: string | null } | null)?.address;
    if (!boundAddr || boundAddr.toLowerCase() !== participantAddress.toLowerCase()) {
      return {
        ok: false,
        error: `On-chain participant wallet (${participantAddress}) does not match user's bound Base Sepolia wallet.`,
      };
    }

    if (entryFeeBaseUnits > 0n) {
      const posted = await postVerifiedPaidEntry(service, {
        userId: input.participantUserId,
        competitionId: input.competitionId,
        escrowCompetitionId: linkedEscrowCompId,
        participant: participantAddress,
        squadId,
        stakeBaseUnits: entryFeeBaseUnits,
        escrowAddress,
        txHash,
        logIndex: ev.logIndex,
      });
      if (!posted.ok) {
        return { ok: false, error: `Escrow entry ledger confirmation failed: ${posted.error}` };
      }
    } else {
      if (BigInt(comp.entry_fee) !== 0n) return { ok: false, error: 'Paid entry requires a positive stake.' };
      const { error: receiptError } = await (service.from('escrow_transactions' as any) as any).upsert(
        {
          competition_id: input.competitionId,
          user_id: input.participantUserId,
          tx_type: 'entry',
          chain_id: BASE_SEPOLIA_CHAIN_ID,
          contract_address: escrowAddress.toLowerCase(),
          tx_hash: txHash,
          status: 'confirmed',
          block_number: receipt.blockNumber ? Number(receipt.blockNumber) : null,
          confirmations: receipt.confirmations,
          idempotency_key: `escrow_entry:${BASE_SEPOLIA_CHAIN_ID}:${txHash}:${ev.logIndex}`,
          payload: {
            escrowCompetitionId: linkedEscrowCompId.toString(),
            participant: participantAddress.toLowerCase(),
            squadId: squadId.toString(),
            entryFeeBaseUnits: entryFeeBaseUnits.toString(),
            platformFeeDeltaBaseUnits: platformFeeDeltaBaseUnits.toString(),
            logIndex: ev.logIndex,
          },
          confirmed_at: new Date().toISOString(),
        },
        { onConflict: 'idempotency_key', ignoreDuplicates: true }
      );
      if (receiptError) return { ok: false, error: receiptError.message };
      const { error: entryError } = await service
        .from('entries')
        .update({ tx_hash: txHash, entry_stake: '0', status: 'confirmed' } as never)
        .eq('competition_id', input.competitionId)
        .eq('user_id', input.participantUserId)
        .select('id').single();
      if (entryError) return { ok: false, error: entryError.message };
    }

    await refreshCompetitionPoolAccounting(
      service,
      input.competitionId,
      comp.escrow_competition_id
    );

    return {
      ok: true,
      escrowCompetitionId: linkedEscrowCompId,
      participantAddress,
      squadId,
      entryFeeBaseUnits,
      platformFeeDeltaBaseUnits,
      confirmations: receipt.confirmations,
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unable to verify participant escrow entry.' };
  }
}

/**
 * Verifies a confirmed Base Sepolia `CompetitionCancelled`, `PrizeClaimed`, `PlatformFeeClaimed`,
 * `EntryRefunded`, or `AdminContributionReclaimed` transaction (>= 12 confirmations) and records it idempotently.
 * Enforces linked escrow_competition_id matching and 100% gross cancellation refund accounting.
 */
export async function verifyAndRecordEscrowLifecycleTx(
  input: {
    competitionId: string;
    txHash: string;
    actorUserId: string;
    expectedType: 'cancel' | 'prize_claim' | 'fee_claim' | 'refund';
  },
  deps?: EscrowVerificationDeps
): Promise<{ ok: true; eventName: string; confirmations: number } | { ok: false; error: string }> {
  try {
    const escrowAddress = resolveEscrowOrFail(deps);
    const txHash = assertValidTxHash(input.txHash);
    const receipt = await requireConfirmedEscrowReceipt(escrowAddress, txHash, deps);

    const expectedEventByType: Record<typeof input.expectedType, string[]> = {
      cancel: ['CompetitionCancelled'],
      prize_claim: ['PrizeClaimed'],
      fee_claim: ['PlatformFeeClaimed'],
      refund: ['EntryRefunded', 'AdminContributionReclaimed'],
    };

    const allowedEvents = expectedEventByType[input.expectedType];
    const candidateEvents = receipt.events.filter((e) => allowedEvents.includes(e.eventName));
    if (candidateEvents.length === 0) {
      return {
        ok: false,
        error: `Expected ${allowedEvents.join(' or ')} event from ${escrowAddress} in ${txHash}, but none was found.`,
      };
    }

    const service = deps?.serviceClient ?? getSupabaseServiceClient();
    const { data: compRow, error: compLoadErr } = await service
      .from('competitions')
      .select('id, status, entry_fee, current_participants, escrow_competition_id')
      .eq('id', input.competitionId)
      .maybeSingle();

    if (compLoadErr || !compRow) {
      return { ok: false, error: compLoadErr?.message || 'Competition not found.' };
    }
    const comp = compRow as unknown as {
      id: string;
      status: string;
      entry_fee: number | string;
      current_participants: number;
      escrow_competition_id?: number | string | null;
    };

    if (!comp.escrow_competition_id) {
      return {
        ok: false,
        error: 'Link this competition to its verified on-chain CompetitionCreated tx before verifying escrow lifecycle transactions.',
      };
    }
    const linkedEscrowCompId = BigInt(comp.escrow_competition_id);

    // For competition-scoped events, strictly match on-chain competitionId against linked escrow_competition_id
    const matched =
      input.expectedType === 'prize_claim'
        ? candidateEvents[0]
        : candidateEvents.find(
            (e) => BigInt(e.args.competitionId as bigint | number | string) === linkedEscrowCompId
          );

    if (!matched) {
      return {
        ok: false,
        error: `No ${allowedEvents.join(' or ')} event matching linked escrow_competition_id (${linkedEscrowCompId}) in ${txHash}.`,
      };
    }

    // Event-specific strict validation before any DB mutation
    const eventPayload: Record<string, unknown> = {
      eventName: matched.eventName,
      escrowCompetitionId: linkedEscrowCompId.toString(),
      usdc: BASE_SEPOLIA_USDC_ADDRESS,
      logIndex: matched.logIndex,
    };

    if (matched.eventName === 'PrizeClaimed') {
      const winnerRaw = String(matched.args.winner ?? '');
      const claimedAmount = BigInt(matched.args.amount as bigint | number | string);
      if (!isAddress(winnerRaw) || claimedAmount <= 0n) {
        return { ok: false, error: 'Decoded PrizeClaimed event has invalid winner or amount.' };
      }
      const winnerAddr = winnerRaw.toLowerCase();
      const { data: claimRow, error: claimLoadErr } = await (service.from('competition_prize_claims' as any) as any)
        .select('id, user_id, amount_base_units, status, credit_status, claim_tx_hash')
        .eq('competition_id', input.competitionId)
        .eq('winner_address', winnerAddr)
        .maybeSingle();

      if (claimLoadErr || !claimRow) {
        return {
          ok: false,
          error: `No matching prize allocation record found for winner ${winnerAddr} in competition ${input.competitionId}.`,
        };
      }
      const claim = claimRow as {
        id: string;
        user_id?: string | null;
        amount_base_units: string | number;
        status: string;
        credit_status?: string | null;
        claim_tx_hash?: string | null;
      };

      // The verified wallet is the source of truth for the recipient; reject any mismatch with the claim.
      const claimUserId = await resolveWalletUserIdByAddress(service, winnerAddr);
      if (!claimUserId) {
        return {
          ok: false,
          error: `No custodial wallet account is linked to verified winner ${winnerAddr}; refusing to credit an unknown recipient.`,
        };
      }
      if (claim.user_id && claim.user_id !== claimUserId) {
        return {
          ok: false,
          error: 'Verified winner wallet does not belong to the allocated prize claim user.',
        };
      }

      const allocatedAmount = safeParseBigInt(claim.amount_base_units);
      if (claimedAmount < allocatedAmount) {
        return {
          ok: false,
          error: `On-chain PrizeClaimed amount (${claimedAmount}) is less than allocated competition prize (${allocatedAmount}).`,
        };
      }
      if (claimedAmount > allocatedAmount) {
        // CompetitionEscrow.claimPrize() pays the winner's cumulative claimablePrizes balance.
        // Delegate to aggregate reconciliation only when multiple claimable DB rows sum exactly to claimedAmount.
        const { data: openClaims } = await (service.from('competition_prize_claims' as any) as any)
          .select('competition_id, amount_base_units, status, credit_status, claim_tx_hash')
          .eq('user_id', claimUserId)
          .eq('winner_address', winnerAddr)
          .eq('status', 'claimable');
        const rows = Array.isArray(openClaims)
          ? (openClaims as Array<{ competition_id: string; amount_base_units: string | number }>)
          : [];
        const aggregateSum = rows.reduce((sum, r) => sum + safeParseBigInt(r.amount_base_units), 0n);
        if (rows.length > 1 && aggregateSum === claimedAmount) {
          const agg = await verifyAndRecordAggregatePrizeClaim(
            {
              competitionIds: rows.map((r) => String(r.competition_id)),
              txHash,
              actorUserId: input.actorUserId,
            },
            {
              ...deps,
              getEscrowAddress: () => escrowAddress,
              verifyTx: async () => receipt,
              serviceClient: service,
            }
          );
          if (!agg.ok) return agg;
          return { ok: true, eventName: matched.eventName, confirmations: receipt.confirmations };
        }
        return {
          ok: false,
          error: `On-chain PrizeClaimed amount (${claimedAmount}) exceeds allocated competition prize (${allocatedAmount}).`,
        };
      }

      eventPayload.winner = winnerAddr;
      eventPayload.amountBaseUnits = claimedAmount.toString();

      try {
        const { data: creditResult, error: creditErr } = await (service.rpc as any)(
          'verify_and_credit_competition_prize',
          {
            p_competition_id: input.competitionId,
            p_winner_address: winnerAddr,
            p_user_id: claimUserId,
            p_claimed_amount_base_units: claimedAmount.toString(),
            p_tx_hash: txHash,
            p_log_index: matched.logIndex,
            p_idempotency_key: `escrow_prize_credit:${BASE_SEPOLIA_CHAIN_ID}:${txHash}:${matched.logIndex}`,
          }
        );
        if (creditErr) {
          try {
            await (service.rpc as any)('record_competition_prize_credit_failure', {
              p_claim_id: claim.id,
              p_error: creditErr.message,
            });
          } catch {
            // Best-effort observability only; the claim remains retryable because the credit rolled back.
          }
          return { ok: false, error: `Verified prize claim but custodial USDC credit failed: ${creditErr.message}` };
        }
        eventPayload.creditStatus =
          (creditResult as { status?: string } | null)?.status ?? 'credited';
        eventPayload.journalEntryId =
          (creditResult as { journalEntryId?: string } | null)?.journalEntryId ?? null;
      } catch (creditThrown) {
        try {
          await (service.rpc as any)('record_competition_prize_credit_failure', {
            p_claim_id: claim.id,
            p_error: creditThrown instanceof Error ? creditThrown.message : 'Unknown prize credit error',
          });
        } catch {
          // Best-effort only.
        }
        throw creditThrown;
      }
    }

    if (matched.eventName === 'PlatformFeeClaimed') {
      const recipientRaw = String(matched.args.recipient ?? '');
      const feeAmount = BigInt(matched.args.amount as bigint | number | string);
      if (!isAddress(recipientRaw) || feeAmount <= 0n) {
        return { ok: false, error: 'Decoded PlatformFeeClaimed event has invalid recipient or amount.' };
      }
      eventPayload.recipient = recipientRaw.toLowerCase();
      eventPayload.amountBaseUnits = feeAmount.toString();
    }

    if (matched.eventName === 'EntryRefunded' || matched.eventName === 'AdminContributionReclaimed') {
      if (comp.status !== 'cancelled') {
        return {
          ok: false,
          error: `Cannot verify ${matched.eventName} while competition status is '${comp.status}'; verify CompetitionCancelled first.`,
        };
      }
    }

    if (matched.eventName === 'EntryRefunded') {
      const participantRaw = String(matched.args.participant ?? '');
      const refundAmount = BigInt(matched.args.amount as bigint | number | string);
      if (!isAddress(participantRaw)) {
        return { ok: false, error: 'Decoded EntryRefunded event has invalid participant address.' };
      }
      const participantAddr = participantRaw.toLowerCase();
      eventPayload.participant = participantAddr;
      eventPayload.amountBaseUnits = refundAmount.toString();

      const { data: walletRow } = await service
        .from('wallet_accounts')
        .select('user_id')
        .ilike('address', participantAddr)
        .maybeSingle();

      const participantUserId = (walletRow as { user_id?: string } | null)?.user_id;
      if (participantUserId && refundAmount > 0n) {
        const { error: refErr } = await (service.rpc as any)('refund_usdc_competition_entry', {
          p_user_id: participantUserId,
          p_competition_id: input.competitionId,
          p_stake_base_units: refundAmount.toString(),
          p_already_in_pool: true,
          p_tx_hash: txHash,
          p_idempotency_key: `escrow_entry_refund:${BASE_SEPOLIA_CHAIN_ID}:${txHash}:${matched.logIndex}`,
        });
        if (refErr) {
          return { ok: false, error: `100% participant refund ledger accounting failed: ${refErr.message}` };
        }
      }
      if (participantUserId) {
        await service
          .from('entries')
          .update({ status: 'refunded' } as never)
          .eq('competition_id', input.competitionId)
          .eq('user_id', participantUserId);
      }
    }

    if (matched.eventName === 'AdminContributionReclaimed') {
      const adminRaw = String(matched.args.administrator ?? '');
      const refundAmount = BigInt(matched.args.amount as bigint | number | string);
      if (!isAddress(adminRaw) || refundAmount <= 0n) {
        return { ok: false, error: 'Decoded AdminContributionReclaimed event has invalid administrator or amount.' };
      }
      const adminAddr = adminRaw.toLowerCase();
      eventPayload.administrator = adminAddr;
      eventPayload.amountBaseUnits = refundAmount.toString();

      const adminUserId = await resolveAdminContributionUserId(service, input.competitionId, adminAddr);
      if (!adminUserId) {
        return {
          ok: false,
          error: `Unable to attribute AdminContributionReclaimed for ${adminAddr} to its original contributor; refusing to misattribute the refund.`,
        };
      }
      eventPayload.adminUserId = adminUserId;

      const { error: adminRefErr } = await (service.rpc as any)('refund_usdc_admin_prize_contribution', {
        p_admin_user_id: adminUserId,
        p_competition_id: input.competitionId,
        p_gross_amount_base_units: refundAmount.toString(),
        p_tx_hash: txHash,
        p_idempotency_key: `escrow_admin_refund:${BASE_SEPOLIA_CHAIN_ID}:${txHash}:${matched.logIndex}`,
      });
      if (adminRefErr) {
        return { ok: false, error: `100% admin contribution refund ledger accounting failed: ${adminRefErr.message}` };
      }

      await (service.from('competition_admin_contributions' as any) as any)
        .update({
          verification_status: 'refunded_onchain',
          refund_tx_hash: txHash,
          refunded_at: new Date().toISOString(),
        })
        .eq('competition_id', input.competitionId)
        .eq('admin_wallet_address', adminAddr)
        .eq('verification_status', 'verified_onchain');

      await refreshCompetitionPoolAccounting(
        service,
        input.competitionId,
        comp.escrow_competition_id
      );
    }

    const dbTxType = input.expectedType === 'cancel' ? 'refund' : input.expectedType;

    const { error: lifecycleError } = await (service.from('escrow_transactions' as any) as any).upsert(
      {
        competition_id: input.competitionId,
        user_id: input.actorUserId,
        tx_type: dbTxType,
        chain_id: BASE_SEPOLIA_CHAIN_ID,
        contract_address: escrowAddress.toLowerCase(),
        tx_hash: txHash,
        status: 'confirmed',
        block_number: receipt.blockNumber ? Number(receipt.blockNumber) : null,
        confirmations: receipt.confirmations,
        idempotency_key: `escrow_${input.expectedType}:${input.competitionId}:${txHash}:${matched.logIndex}`,
        payload: eventPayload,
        confirmed_at: new Date().toISOString(),
      },
      { onConflict: 'idempotency_key', ignoreDuplicates: true }
    );

    if (lifecycleError) return { ok: false, error: 'Failed to persist escrow receipt. Retry reconciliation.' };
    if (input.expectedType === 'cancel') {
      const { error: cancelError } = await service
        .from('competitions')
        .update({
          status: 'cancelled',
          is_published: false,
          platform_fee: '0',
          updated_at: new Date().toISOString(),
        } as never)
        .eq('id', input.competitionId);
      if (cancelError) return { ok: false, error: 'Failed to persist cancellation. Retry reconciliation.' };
    }

    return { ok: true, eventName: matched.eventName, confirmations: receipt.confirmations };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unable to verify escrow lifecycle transaction.' };
  }
}

/**
 * Verifies a confirmed Base Sepolia cumulative `PrizeClaimed` transaction spanning one or more
 * settled competitions whose uncredited allocations sum EXACTLY to the on-chain event amount.
 * Preserves per-competition ledger journals and leaves the 5% fee / 95% payout split unchanged.
 */
export async function verifyAndRecordAggregatePrizeClaim(
  input: {
    competitionIds: string[];
    txHash: string;
    actorUserId: string;
  },
  deps?: EscrowVerificationDeps
): Promise<
  | { ok: true; competitionIds: string[]; totalBaseUnits: bigint; confirmations: number; status: string }
  | { ok: false; error: string }
> {
  try {
    const escrowAddress = resolveEscrowOrFail(deps);
    const txHash = assertValidTxHash(input.txHash);
    const uniqueCompIds = [...new Set(input.competitionIds.map((id) => id.trim()).filter(Boolean))];
    if (uniqueCompIds.length === 0) {
      return { ok: false, error: 'At least one competition ID is required for aggregate prize claim verification.' };
    }

    const receipt = await requireConfirmedEscrowReceipt(escrowAddress, txHash, deps);
    const prizeEvents = receipt.events.filter((e) => e.eventName === 'PrizeClaimed');
    if (prizeEvents.length !== 1) {
      return {
        ok: false,
        error: `Expected exactly 1 PrizeClaimed event from ${escrowAddress} in ${txHash}, found ${prizeEvents.length}.`,
      };
    }

    const ev = prizeEvents[0];
    const winnerRaw = String(ev.args.winner ?? '');
    const claimedAmount = BigInt(ev.args.amount as bigint | number | string);
    if (!isAddress(winnerRaw) || claimedAmount <= 0n) {
      return { ok: false, error: 'Decoded PrizeClaimed event has invalid winner or amount.' };
    }
    const winnerAddr = winnerRaw.toLowerCase();
    const service = deps?.serviceClient ?? getSupabaseServiceClient();

    const claimUserId = await resolveWalletUserIdByAddress(service, winnerAddr);
    if (!claimUserId) {
      return {
        ok: false,
        error: `No custodial wallet account is linked to verified winner ${winnerAddr}; refusing to credit an unknown recipient.`,
      };
    }

    const { data: rpcRes, error: rpcErr } = await (service.rpc as any)(
      'verify_and_credit_aggregate_competition_prizes',
      {
        p_competition_ids: uniqueCompIds,
        p_winner_address: winnerAddr,
        p_user_id: claimUserId,
        p_claimed_amount_base_units: claimedAmount.toString(),
        p_tx_hash: txHash,
        p_log_index: ev.logIndex,
      }
    );
    if (rpcErr || !rpcRes) {
      return {
        ok: false,
        error: `Aggregate prize claim credit failed: ${rpcErr?.message ?? 'missing RPC result'}`,
      };
    }

    const primaryCompId = uniqueCompIds[0];
    const { error: txErr } = await (service.from('escrow_transactions' as any) as any).upsert(
      {
        competition_id: primaryCompId,
        user_id: input.actorUserId,
        tx_type: 'prize_claim',
        chain_id: BASE_SEPOLIA_CHAIN_ID,
        contract_address: escrowAddress.toLowerCase(),
        tx_hash: txHash,
        status: 'confirmed',
        block_number: receipt.blockNumber ? Number(receipt.blockNumber) : null,
        confirmations: receipt.confirmations,
        idempotency_key: `escrow_prize_claim_agg:${BASE_SEPOLIA_CHAIN_ID}:${txHash}:${ev.logIndex}`,
        payload: {
          eventName: 'PrizeClaimed',
          winner: winnerAddr,
          amountBaseUnits: claimedAmount.toString(),
          competitionIds: uniqueCompIds,
          logIndex: ev.logIndex,
          creditStatus: (rpcRes as { status?: string }).status ?? 'credited',
          journalEntryIds: (rpcRes as { journalEntryIds?: string[] }).journalEntryIds ?? [],
        },
        confirmed_at: new Date().toISOString(),
      },
      { onConflict: 'tx_hash', ignoreDuplicates: true }
    );
    if (txErr) {
      return { ok: false, error: 'Credited aggregate prizes but failed to persist escrow receipt. Retry reconciliation.' };
    }

    return {
      ok: true,
      competitionIds: uniqueCompIds,
      totalBaseUnits: claimedAmount,
      confirmations: receipt.confirmations,
      status: String((rpcRes as { status?: string }).status ?? 'credited'),
    };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unable to verify aggregate prize claim.' };
  }
}
