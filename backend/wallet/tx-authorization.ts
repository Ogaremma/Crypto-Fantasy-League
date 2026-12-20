import 'server-only';

import crypto from 'node:crypto';
import { decodeEventLog, getAddress, keccak256, stringToHex, type Address, type Hex } from 'viem';
import { getSupabaseServiceClient } from '@backend/supabase/server';
import {
  assertRpcIsBaseSepolia,
  createBaseSepoliaEscrowReadClient,
  readClaimablePrizeOnChain,
  readParticipantStakeOnChain,
  verifyEscrowTransactionOnChain,
} from '@backend/escrow/client';
import { isPaidUsdcEntryEnabled, verifyEscrowHoldsUsdc } from '@backend/escrow/competition-entry';
import {
  verifyAndRecordAggregatePrizeClaim,
  verifyAndRecordEscrowLifecycleTx,
  verifyAndRecordParticipantEscrowEntry,
} from '@backend/escrow/service';
import { resolveExpectedRpId } from '@backend/wallet/passkey';
import { assertTestnetOnly, isSupabaseConfigured } from '@/lib/config';
import {
  BASE_SEPOLIA_CHAIN_ID,
  BASE_SEPOLIA_USDC_ADDRESS,
  DEPLOYED_BASE_SEPOLIA_ESCROW,
  MIN_DEPOSIT_CONFIRMATIONS,
} from '@/lib/custodial-usdc';
import { ERC20_METADATA_ABI } from '@/lib/escrow-abi';
import {
  prepareWalletApproval,
  verifyWalletSignature,
  type ApprovalRequest,
  type WalletOperation,
} from '@/lib/base-sepolia-approval';
import { redactSensitive } from '@backend/signing/policy';

const AUTH_TTL_MS = 120_000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_GAS_LIMIT = 1_000_000n;
const MAX_FEE_PER_GAS_CAP = 10_000_000_000n; // 10 gwei (matches base-sepolia-approval.ts)

export type PrepareTxInput =
  | { kind: 'approveEntry'; competitionId: string }
  | { kind: 'enter'; competitionId: string }
  | { kind: 'claim'; competitionId: string }
  | { kind: 'claimAggregate' }
  | { kind: 'refund'; competitionId: string }
  | { kind: 'withdraw'; withdrawalId: string };

export type SerializedApprovalRequest = {
  wallet: Address;
  nonce: number;
  gas: string;
  maxFeePerGas: string;
  maxPriorityFeePerGas: string;
  operation: Record<string, unknown>;
};

export function isParticipantTxEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = (env.BASE_SEPOLIA_PARTICIPANT_TX_ENABLED ?? '').trim().replace(/^["']|["']$/g, '').trim();
  return raw === 'true';
}

export function serializeApprovalRequest(req: ApprovalRequest): SerializedApprovalRequest {
  const op = req.operation;
  let serializedOp: Record<string, unknown>;
  switch (op.kind) {
    case 'approveEntry':
    case 'enter':
      serializedOp = { kind: op.kind, competitionId: op.competitionId.toString(), squadId: op.squadId, amount: op.amount.toString() };
      break;
    case 'approveFunding':
    case 'fund':
      serializedOp = { kind: op.kind, competitionId: op.competitionId.toString(), amount: op.amount.toString() };
      break;
    case 'claim':
      serializedOp = { kind: op.kind, competitionId: op.competitionId.toString(), allocation: op.allocation.toString(), claimable: op.claimable.toString() };
      break;
    case 'claimAggregate':
      serializedOp = {
        kind: op.kind,
        competitionIds: op.competitionIds.map((c) => c.toString()),
        allocations: op.allocations.map((a) => a.toString()),
        claimable: op.claimable.toString(),
      };
      break;
    case 'refund':
      serializedOp = { kind: op.kind, competitionId: op.competitionId.toString(), amount: op.amount.toString() };
      break;
    case 'withdraw':
      serializedOp = { kind: op.kind, destination: op.destination, amount: op.amount.toString() };
      break;
  }
  return {
    wallet: req.wallet,
    nonce: req.nonce,
    gas: req.gas.toString(),
    maxFeePerGas: req.maxFeePerGas.toString(),
    maxPriorityFeePerGas: req.maxPriorityFeePerGas.toString(),
    operation: serializedOp,
  };
}

export function deserializeApprovalRequest(raw: SerializedApprovalRequest): ApprovalRequest {
  const op = raw.operation as Record<string, any>;
  let operation: WalletOperation;
  switch (op.kind) {
    case 'approveEntry':
    case 'enter':
      operation = { kind: op.kind, competitionId: BigInt(op.competitionId), squadId: String(op.squadId), amount: BigInt(op.amount) };
      break;
    case 'claim':
      operation = { kind: 'claim', competitionId: BigInt(op.competitionId), allocation: BigInt(op.allocation), claimable: BigInt(op.claimable) };
      break;
    case 'claimAggregate':
      operation = {
        kind: 'claimAggregate',
        competitionIds: (op.competitionIds as string[]).map((c) => BigInt(c)),
        allocations: (op.allocations as string[]).map((a) => BigInt(a)),
        claimable: BigInt(op.claimable),
      };
      break;
    case 'refund':
      operation = { kind: 'refund', competitionId: BigInt(op.competitionId), amount: BigInt(op.amount) };
      break;
    case 'withdraw':
      operation = { kind: 'withdraw', destination: getAddress(op.destination), amount: BigInt(op.amount) };
      break;
    default:
      throw new Error('Unsupported stored wallet operation.');
  }
  return {
    wallet: getAddress(raw.wallet),
    nonce: Number(raw.nonce),
    gas: BigInt(raw.gas),
    maxFeePerGas: BigInt(raw.maxFeePerGas),
    maxPriorityFeePerGas: BigInt(raw.maxPriorityFeePerGas),
    operation,
  };
}

function computeParticipantReviewDigest(input: {
  planDigest: Hex;
  organizationId: string;
  credentialId: string;
  rpId: string;
  authorizationId: string;
  expiresAtMs: number;
}): Hex {
  return keccak256(
    stringToHex(
      JSON.stringify([
        'cfl/participant-review/v1',
        input.planDigest,
        input.organizationId,
        input.credentialId,
        input.rpId,
        input.authorizationId,
        input.expiresAtMs,
      ])
    )
  );
}

function defaultGasForOperation(kind: PrepareTxInput['kind']): bigint {
  switch (kind) {
    case 'approveEntry':
      return 80_000n;
    case 'withdraw':
      return 90_000n;
    case 'claim':
    case 'claimAggregate':
    case 'refund':
      return 180_000n;
    case 'enter':
      return 300_000n;
  }
}

export async function prepareParticipantTxAuthorization(input: {
  userId: string;
  passkeyId: string;
  mfaAal2: boolean;
  operation: PrepareTxInput;
}): Promise<
  | {
      ok: true;
      authorizationId: string;
      request: SerializedApprovalRequest;
      binding: {
        wallet: Address;
        organizationId: string;
        credentialId: string;
        rpId: string;
        authorizationId: string;
        expiresAtMs: number;
      };
      reviewDigest: Hex;
      planDigest: Hex;
    }
  | { ok: false; status: number; error: string }
> {
  if (!isSupabaseConfigured()) return { ok: false, status: 503, error: 'Supabase is not configured.' };
  try {
    assertTestnetOnly('Base Sepolia participant transaction preparation');
  } catch (err) {
    return { ok: false, status: 403, error: err instanceof Error ? err.message : 'Mainnet disabled.' };
  }
  if (!isParticipantTxEnabled()) {
    return { ok: false, status: 503, error: 'Participant Base Sepolia transaction execution is disabled.' };
  }
  if (!UUID_RE.test(input.passkeyId)) {
    return { ok: false, status: 400, error: 'Valid passkeyId is required.' };
  }
  if ((input.operation.kind === 'approveEntry' || input.operation.kind === 'enter') && !isPaidUsdcEntryEnabled()) {
    return { ok: false, status: 503, error: 'Paid USDC competition entries are disabled.' };
  }
  if (input.operation.kind === 'withdraw' && !input.mfaAal2) {
    return { ok: false, status: 403, error: 'Verify two-factor authentication (AAL2) before signing a withdrawal.' };
  }

  const service = getSupabaseServiceClient();
  const [{ data: wallet }, { data: passkey }] = await Promise.all([
    (service.from('wallet_accounts') as any)
      .select('id, provider, status, chain_id, address, provider_sub_org_id, provider_user_id')
      .eq('user_id', input.userId)
      .maybeSingle(),
    (service.from('wallet_passkeys' as any) as any)
      .select('id, wallet_account_id, provider_sub_org_id, credential_id, rp_id, status')
      .eq('id', input.passkeyId)
      .eq('user_id', input.userId)
      .eq('status', 'active')
      .maybeSingle(),
  ]);

  const subOrgId = wallet?.provider_sub_org_id || wallet?.provider_user_id;
  if (!wallet || wallet.provider !== 'turnkey' || wallet.status !== 'ready' || wallet.chain_id !== BASE_SEPOLIA_CHAIN_ID || !wallet.address || !subOrgId) {
    return { ok: false, status: 409, error: 'Ready Turnkey Base Sepolia wallet not found.' };
  }
  if (!passkey || passkey.wallet_account_id !== wallet.id || passkey.provider_sub_org_id !== subOrgId) {
    return { ok: false, status: 404, error: 'Active passkey for this wallet was not found.' };
  }

  const expectedRpId = resolveExpectedRpId();
  if (String(passkey.rp_id).toLowerCase() !== expectedRpId) {
    return { ok: false, status: 400, error: 'Passkey RP ID does not match the current origin.' };
  }

  const walletAddress = getAddress(String(wallet.address));
  const client = createBaseSepoliaEscrowReadClient();
  await assertRpcIsBaseSepolia(client);

  let walletOp: WalletOperation;
  let relatedCompetitionId: string | null = null;
  let relatedCompetitionIds: string[] | null = null;
  let relatedWithdrawalId: string | null = null;

  if (input.operation.kind === 'approveEntry' || input.operation.kind === 'enter') {
    const compId = input.operation.competitionId;
    if (!UUID_RE.test(compId)) return { ok: false, status: 400, error: 'Invalid competitionId.' };
    const [{ data: comp }, { data: entry }, onChainUsdc] = await Promise.all([
      service.from('competitions').select('id, status, escrow_competition_id').eq('id', compId).maybeSingle(),
      service.from('entries').select('id, squad_id, entry_stake, status').eq('competition_id', compId).eq('user_id', input.userId).maybeSingle(),
      client.readContract({ address: BASE_SEPOLIA_USDC_ADDRESS, abi: ERC20_METADATA_ABI, functionName: 'balanceOf', args: [walletAddress] }),
    ]);
    const c = comp as { id?: string; status?: string; escrow_competition_id?: string | number | null } | null;
    const e = entry as { id?: string; squad_id?: string; entry_stake?: string | number; status?: string } | null;
    if (!c?.escrow_competition_id || c.status !== 'registration_open') {
      return { ok: false, status: 409, error: 'Competition is not open and linked to CompetitionEscrow.' };
    }
    if (!e || e.status !== 'pending' || !e.squad_id) {
      return { ok: false, status: 409, error: 'Reserve a pending paid entry before signing the escrow transaction.' };
    }
    const stake = BigInt(String(e.entry_stake ?? '0'));
    if (stake <= 0n) return { ok: false, status: 400, error: 'Pending entry stake must be positive.' };
    if (onChainUsdc < stake) {
      return { ok: false, status: 409, error: 'In-app wallet has insufficient on-chain Base Sepolia USDC for this stake.' };
    }
    if (input.operation.kind === 'enter') {
      const allowance = await client.readContract({
        address: BASE_SEPOLIA_USDC_ADDRESS,
        abi: ERC20_METADATA_ABI,
        functionName: 'allowance',
        args: [walletAddress, DEPLOYED_BASE_SEPOLIA_ESCROW],
      });
      if (allowance < stake) {
        return { ok: false, status: 409, error: 'Approve CompetitionEscrow to spend the stake amount first.' };
      }
    }
    relatedCompetitionId = compId;
    walletOp = {
      kind: input.operation.kind,
      competitionId: BigInt(c.escrow_competition_id),
      squadId: e.squad_id,
      amount: stake,
    };
  } else if (input.operation.kind === 'claim') {
    const compId = input.operation.competitionId;
    if (!UUID_RE.test(compId)) return { ok: false, status: 400, error: 'Invalid competitionId.' };
    const [{ data: comp }, { data: claim }, claimable] = await Promise.all([
      service.from('competitions').select('id, escrow_competition_id').eq('id', compId).maybeSingle(),
      (service.from('competition_prize_claims' as any) as any)
        .select('id, amount_base_units, status')
        .eq('competition_id', compId)
        .eq('user_id', input.userId)
        .ilike('winner_address', walletAddress.toLowerCase())
        .maybeSingle(),
      readClaimablePrizeOnChain(DEPLOYED_BASE_SEPOLIA_ESCROW, walletAddress),
    ]);
    const c = comp as { escrow_competition_id?: string | number | null } | null;
    if (!c?.escrow_competition_id || !claim || claim.status !== 'claimable') {
      return { ok: false, status: 404, error: 'No claimable prize found for this competition.' };
    }
    const allocation = BigInt(String(claim.amount_base_units));
    if (claimable !== allocation) {
      return { ok: false, status: 409, error: 'Multiple claimable prizes detected on-chain; use claimAggregate instead.' };
    }
    relatedCompetitionId = compId;
    walletOp = { kind: 'claim', competitionId: BigInt(c.escrow_competition_id), allocation, claimable };
  } else if (input.operation.kind === 'claimAggregate') {
    const [{ data: rows, error: rowsErr }, claimable] = await Promise.all([
      (service.from('competition_prize_claims' as any) as any)
        .select('competition_id, amount_base_units, competitions(escrow_competition_id)')
        .eq('user_id', input.userId)
        .ilike('winner_address', walletAddress.toLowerCase())
        .eq('status', 'claimable')
        .order('id', { ascending: true }),
      readClaimablePrizeOnChain(DEPLOYED_BASE_SEPOLIA_ESCROW, walletAddress),
    ]);
    if (rowsErr || !Array.isArray(rows) || rows.length === 0) {
      return { ok: false, status: 404, error: 'No claimable prizes found.' };
    }
    const dbCompIds: string[] = [];
    const escrowIds: bigint[] = [];
    const allocations: bigint[] = [];
    for (const r of rows) {
      const compObj = Array.isArray(r.competitions) ? r.competitions[0] : r.competitions;
      if (!compObj?.escrow_competition_id) {
        return { ok: false, status: 409, error: 'One of the claimable competitions is missing an escrow ID.' };
      }
      dbCompIds.push(String(r.competition_id));
      escrowIds.push(BigInt(String(compObj.escrow_competition_id)));
      allocations.push(BigInt(String(r.amount_base_units)));
    }
    const sum = allocations.reduce((a, b) => a + b, 0n);
    if (sum !== claimable || claimable <= 0n) {
      return { ok: false, status: 409, error: 'Recorded claimable prizes do not match on-chain claimablePrizes balance.' };
    }
    relatedCompetitionId = dbCompIds[0];
    relatedCompetitionIds = dbCompIds;
    walletOp = { kind: 'claimAggregate', competitionIds: escrowIds, allocations, claimable };
  } else if (input.operation.kind === 'refund') {
    const compId = input.operation.competitionId;
    if (!UUID_RE.test(compId)) return { ok: false, status: 400, error: 'Invalid competitionId.' };
    const { data: comp } = await service.from('competitions').select('id, status, escrow_competition_id').eq('id', compId).maybeSingle();
    const c = comp as { status?: string; escrow_competition_id?: string | number | null } | null;
    if (!c?.escrow_competition_id || c.status !== 'cancelled') {
      return { ok: false, status: 409, error: 'Competition must be cancelled before claiming an escrow refund.' };
    }
    const escrowId = BigInt(c.escrow_competition_id);
    const stake = await readParticipantStakeOnChain(DEPLOYED_BASE_SEPOLIA_ESCROW, escrowId, walletAddress);
    if (stake <= 0n) {
      return { ok: false, status: 404, error: 'No refundable on-chain stake found for this wallet.' };
    }
    relatedCompetitionId = compId;
    walletOp = { kind: 'refund', competitionId: escrowId, amount: stake };
  } else {
    const wdId = input.operation.withdrawalId;
    if (!UUID_RE.test(wdId)) return { ok: false, status: 400, error: 'Invalid withdrawalId.' };
    const [{ data: wd }, onChainUsdc] = await Promise.all([
      (service.from('usdc_withdrawals' as any) as any)
        .select('id, user_id, destination_address, amount_base_units, chain_id, status, mfa_verified, tx_hash')
        .eq('id', wdId)
        .eq('user_id', input.userId)
        .maybeSingle(),
      client.readContract({ address: BASE_SEPOLIA_USDC_ADDRESS, abi: ERC20_METADATA_ABI, functionName: 'balanceOf', args: [walletAddress] }),
    ]);
    if (!wd || wd.chain_id !== BASE_SEPOLIA_CHAIN_ID || !wd.mfa_verified || wd.tx_hash || !['signing_disabled', 'queued'].includes(wd.status)) {
      return { ok: false, status: 409, error: 'Withdrawal reservation is not available for signing.' };
    }
    const amount = BigInt(String(wd.amount_base_units));
    if (onChainUsdc < amount) {
      return { ok: false, status: 409, error: 'In-app wallet has insufficient on-chain Base Sepolia USDC for this withdrawal.' };
    }
    relatedWithdrawalId = wdId;
    walletOp = { kind: 'withdraw', destination: getAddress(String(wd.destination_address)), amount };
  }

  const [nonce, fees] = await Promise.all([
    client.getTransactionCount({ address: walletAddress, blockTag: 'pending' }),
    client.estimateFeesPerGas(),
  ]);
  const maxPriorityFeePerGas = (fees.maxPriorityFeePerGas ?? 1_000_000n) > MAX_FEE_PER_GAS_CAP
    ? MAX_FEE_PER_GAS_CAP
    : (fees.maxPriorityFeePerGas ?? 1_000_000n);
  const rawMaxFee = fees.maxFeePerGas ?? (maxPriorityFeePerGas * 2n + 10_000_000n);
  const maxFeePerGas = rawMaxFee > MAX_FEE_PER_GAS_CAP ? MAX_FEE_PER_GAS_CAP : (rawMaxFee < maxPriorityFeePerGas ? maxPriorityFeePerGas : rawMaxFee);

  // Build unsigned draft first to estimate gas on the exact encoded calldata.
  const draftReq: ApprovalRequest = {
    wallet: walletAddress,
    operation: walletOp,
    nonce,
    gas: defaultGasForOperation(input.operation.kind),
    maxFeePerGas,
    maxPriorityFeePerGas,
  };
  let draftPlan;
  try {
    draftPlan = prepareWalletApproval(draftReq);
  } catch (err) {
    return { ok: false, status: 400, error: err instanceof Error ? err.message : 'Invalid wallet transaction.' };
  }

  let gas = draftReq.gas;
  try {
    const estimated = await client.estimateGas({ account: walletAddress, to: draftPlan.tx.to, data: draftPlan.tx.data, value: 0n });
    const buffered = (estimated * 125n) / 100n;
    gas = buffered > MAX_GAS_LIMIT ? MAX_GAS_LIMIT : buffered < 21_000n ? 21_000n : buffered;
  } catch {
    // Keep conservative operation default if estimation fails on pre-approval checks.
  }

  const finalReq: ApprovalRequest = { ...draftReq, gas };
  const plan = prepareWalletApproval(finalReq);
  const expiresAtMs = Date.now() + AUTH_TTL_MS;
  const serializedReq = serializeApprovalRequest(finalReq);

  const authorizationId = crypto.randomUUID();
  const reviewDigest = computeParticipantReviewDigest({
    planDigest: plan.digest,
    organizationId: String(subOrgId),
    credentialId: String(passkey.credential_id),
    rpId: expectedRpId,
    authorizationId,
    expiresAtMs,
  });

  const { error: insErr } = await (service.from('wallet_tx_authorizations' as any) as any)
    .insert({
      id: authorizationId,
      user_id: input.userId,
      wallet_account_id: wallet.id,
      passkey_id: passkey.id,
      chain_id: BASE_SEPOLIA_CHAIN_ID,
      wallet_address: walletAddress.toLowerCase(),
      operation_kind: input.operation.kind,
      request_json: serializedReq,
      plan_digest: plan.digest,
      review_digest: reviewDigest,
      related_competition_id: relatedCompetitionId,
      related_competition_ids: relatedCompetitionIds,
      related_withdrawal_id: relatedWithdrawalId,
      status: 'issued',
      expires_at: new Date(expiresAtMs).toISOString(),
    });

  if (insErr) {
    return { ok: false, status: 503, error: 'Unable to issue transaction authorization. Ensure lifecycle migration is applied.' };
  }

  return {
    ok: true,
    authorizationId,
    request: serializedReq,
    binding: {
      wallet: walletAddress,
      organizationId: String(subOrgId),
      credentialId: String(passkey.credential_id),
      rpId: expectedRpId,
      authorizationId,
      expiresAtMs,
    },
    reviewDigest,
    planDigest: plan.digest,
  };
}

export async function broadcastParticipantTxAuthorization(input: {
  userId: string;
  authorizationId: string;
  signedTransaction: string;
  turnkeyActivityId?: string | null;
}): Promise<{ ok: true; txHash: Hex; status: 'broadcasted'; confirmationsRequired: number } | { ok: false; status: number; error: string }> {
  if (!isSupabaseConfigured()) return { ok: false, status: 503, error: 'Supabase is not configured.' };
  try {
    assertTestnetOnly('Base Sepolia participant transaction broadcast');
  } catch (err) {
    return { ok: false, status: 403, error: err instanceof Error ? err.message : 'Mainnet disabled.' };
  }
  if (!isParticipantTxEnabled()) {
    return { ok: false, status: 503, error: 'Participant Base Sepolia transaction execution is disabled.' };
  }
  if (!UUID_RE.test(input.authorizationId) || typeof input.signedTransaction !== 'string') {
    return { ok: false, status: 400, error: 'Valid authorizationId and signedTransaction are required.' };
  }
  const activityId = input.turnkeyActivityId && UUID_RE.test(input.turnkeyActivityId) ? input.turnkeyActivityId : null;

  const service = getSupabaseServiceClient();
  const { data: authRow, error: loadErr } = await (service.from('wallet_tx_authorizations' as any) as any)
    .select('id, user_id, operation_kind, request_json, status, expires_at, related_withdrawal_id')
    .eq('id', input.authorizationId)
    .eq('user_id', input.userId)
    .maybeSingle();

  if (loadErr || !authRow) return { ok: false, status: 404, error: 'Transaction authorization not found.' };
  if (authRow.status !== 'issued') {
    return { ok: false, status: 409, error: `Authorization already consumed (status: ${authRow.status}).` };
  }
  if ((authRow.operation_kind === 'approveEntry' || authRow.operation_kind === 'enter') && !isPaidUsdcEntryEnabled()) {
    return { ok: false, status: 503, error: 'Paid USDC competition entries are disabled.' };
  }
  if (Date.parse(String(authRow.expires_at)) <= Date.now()) {
    return { ok: false, status: 410, error: 'Transaction authorization has expired.' };
  }

  let approvalReq: ApprovalRequest;
  let verifiedHash: Hex;
  try {
    approvalReq = deserializeApprovalRequest(authRow.request_json as SerializedApprovalRequest);
    verifiedHash = await verifyWalletSignature(approvalReq, input.signedTransaction as Hex);
  } catch (err) {
    return { ok: false, status: 400, error: err instanceof Error ? err.message : 'Invalid signed transaction.' };
  }

  const client = createBaseSepoliaEscrowReadClient();
  await assertRpcIsBaseSepolia(client);

  // Preflight eth_call before consuming single-use authorization / binding withdrawal hash.
  try {
    const { tx } = prepareWalletApproval(approvalReq);
    await client.call({ account: approvalReq.wallet, to: tx.to, data: tx.data, value: 0n });
  } catch (err) {
    return {
      ok: false,
      status: 409,
      error: redactSensitive(err instanceof Error ? err.message : 'Transaction simulation reverted.') ?? 'Transaction simulation reverted.',
    };
  }

  // Atomically consume the authorization (and bind withdrawal tx_hash in status 'queued') before broadcast.
  const { error: consumeErr } = await (service.rpc as any)('consume_wallet_tx_authorization', {
    p_id: input.authorizationId,
    p_user_id: input.userId,
    p_tx_hash: verifiedHash,
    p_activity_id: activityId,
  });
  if (consumeErr) {
    return { ok: false, status: 409, error: consumeErr.message || 'Authorization could not be consumed.' };
  }

  try {
    const sentHash = await client.sendRawTransaction({ serializedTransaction: input.signedTransaction as Hex });
    if (sentHash.toLowerCase() !== verifiedHash.toLowerCase()) {
      throw new Error('RPC returned a different transaction hash than verified.');
    }
  } catch (err) {
    const safeErr = redactSensitive(err instanceof Error ? err.message : 'RPC broadcast failed.') ?? 'RPC broadcast failed.';
    await (service.from('wallet_tx_authorizations' as any) as any)
      .update({ status: 'failed', error_safe: safeErr, updated_at: new Date().toISOString() })
      .eq('id', input.authorizationId);
    return { ok: false, status: 502, error: safeErr };
  }

  await (service.from('wallet_tx_authorizations' as any) as any)
    .update({ status: 'broadcasted', error_safe: null, updated_at: new Date().toISOString() })
    .eq('id', input.authorizationId);

  if (authRow.related_withdrawal_id) {
    await (service.from('usdc_withdrawals' as any) as any)
      .update({ status: 'broadcasted', updated_at: new Date().toISOString() })
      .eq('id', authRow.related_withdrawal_id)
      .eq('user_id', input.userId);
  }

  return { ok: true, txHash: verifiedHash, status: 'broadcasted', confirmationsRequired: MIN_DEPOSIT_CONFIRMATIONS };
}

export async function confirmParticipantTxAuthorization(input: {
  userId: string;
  authorizationId: string;
}): Promise<
  | { ok: true; status: 'pending' | 'confirmed'; txHash: Hex; confirmations: number; required: number }
  | { ok: false; status: number; error: string }
> {
  if (!isSupabaseConfigured()) return { ok: false, status: 503, error: 'Supabase is not configured.' };
  assertTestnetOnly('Base Sepolia participant transaction confirmation');
  if (!UUID_RE.test(input.authorizationId)) return { ok: false, status: 400, error: 'Invalid authorizationId.' };

  const service = getSupabaseServiceClient();
  const { data: authRow, error: loadErr } = await (service.from('wallet_tx_authorizations' as any) as any)
    .select('*')
    .eq('id', input.authorizationId)
    .eq('user_id', input.userId)
    .maybeSingle();

  if (loadErr || !authRow || !authRow.tx_hash) {
    return { ok: false, status: 404, error: 'Broadcasted transaction authorization not found.' };
  }
  const txHash = String(authRow.tx_hash) as Hex;
  if (authRow.status === 'confirmed') {
    return { ok: true, status: 'confirmed', txHash, confirmations: MIN_DEPOSIT_CONFIRMATIONS, required: MIN_DEPOSIT_CONFIRMATIONS };
  }
  if (!['broadcasted', 'consuming'].includes(authRow.status)) {
    return { ok: false, status: 409, error: `Authorization cannot be confirmed from status "${authRow.status}".` };
  }

  const approvalReq = deserializeApprovalRequest(authRow.request_json as SerializedApprovalRequest);
  const client = createBaseSepoliaEscrowReadClient();
  await assertRpcIsBaseSepolia(client);

  let receipt;
  try {
    receipt = await client.getTransactionReceipt({ hash: txHash });
  } catch {
    return { ok: true, status: 'pending', txHash, confirmations: 0, required: MIN_DEPOSIT_CONFIRMATIONS };
  }
  const latestBlock = await client.getBlockNumber();
  const confirmations = latestBlock >= receipt.blockNumber ? Number(latestBlock - receipt.blockNumber + 1n) : 0;

  if (receipt.status === 'reverted') {
    if (confirmations >= MIN_DEPOSIT_CONFIRMATIONS) {
      await (service.from('wallet_tx_authorizations' as any) as any)
        .update({ status: 'failed', error_safe: 'Transaction reverted on Base Sepolia.', updated_at: new Date().toISOString() })
        .eq('id', input.authorizationId);
    }
    return { ok: false, status: 409, error: 'Transaction reverted on Base Sepolia; no ledger state was confirmed.' };
  }
  if (confirmations < MIN_DEPOSIT_CONFIRMATIONS) {
    return { ok: true, status: 'pending', txHash, confirmations, required: MIN_DEPOSIT_CONFIRMATIONS };
  }

  const op = approvalReq.operation;
  if (op.kind === 'enter') {
    const escrowReceipt = await verifyEscrowTransactionOnChain({ escrowAddress: DEPLOYED_BASE_SEPOLIA_ESCROW, txHash, minConfirmations: MIN_DEPOSIT_CONFIRMATIONS });
    const entered = escrowReceipt.events.find((e) => e.eventName === 'CompetitionEntered');
    if (!entered) return { ok: false, status: 409, error: 'No CompetitionEntered event found in receipt.' };
    const holds = await verifyEscrowHoldsUsdc(DEPLOYED_BASE_SEPOLIA_ESCROW, op.amount);
    if (!holds.ok) return { ok: false, status: 409, error: holds.error };
    const res = await verifyAndRecordParticipantEscrowEntry(
      { competitionId: String(authRow.related_competition_id), txHash, participantUserId: input.userId, expectedStakeBaseUnits: op.amount },
      { getEscrowAddress: () => DEPLOYED_BASE_SEPOLIA_ESCROW, verifyTx: async () => escrowReceipt, serviceClient: service }
    );
    if (!res.ok) return { ok: false, status: 409, error: res.error };
  } else if (op.kind === 'claim') {
    const res = await verifyAndRecordEscrowLifecycleTx(
      { competitionId: String(authRow.related_competition_id), txHash, actorUserId: input.userId, expectedType: 'prize_claim' },
      { getEscrowAddress: () => DEPLOYED_BASE_SEPOLIA_ESCROW, serviceClient: service }
    );
    if (!res.ok) return { ok: false, status: 409, error: res.error };
  } else if (op.kind === 'claimAggregate') {
    const compIds = Array.isArray(authRow.related_competition_ids) ? (authRow.related_competition_ids as string[]) : [];
    const res = await verifyAndRecordAggregatePrizeClaim(
      { competitionIds: compIds, txHash, actorUserId: input.userId },
      { getEscrowAddress: () => DEPLOYED_BASE_SEPOLIA_ESCROW, serviceClient: service }
    );
    if (!res.ok) return { ok: false, status: 409, error: res.error };
  } else if (op.kind === 'refund') {
    const res = await verifyAndRecordEscrowLifecycleTx(
      { competitionId: String(authRow.related_competition_id), txHash, actorUserId: input.userId, expectedType: 'refund' },
      { getEscrowAddress: () => DEPLOYED_BASE_SEPOLIA_ESCROW, serviceClient: service }
    );
    if (!res.ok) return { ok: false, status: 409, error: res.error };
  } else if (op.kind === 'withdraw') {
    let matchedTransfer = false;
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== BASE_SEPOLIA_USDC_ADDRESS.toLowerCase()) continue;
      try {
        const decoded = decodeEventLog({ abi: ERC20_METADATA_ABI, data: log.data, topics: log.topics });
        if (decoded.eventName !== 'Transfer') continue;
        const args = decoded.args as { from: Address; to: Address; value: bigint };
        if (
          args.from.toLowerCase() === approvalReq.wallet.toLowerCase() &&
          args.to.toLowerCase() === op.destination.toLowerCase() &&
          args.value === op.amount
        ) {
          matchedTransfer = true;
          break;
        }
      } catch {
        // ignore non-Transfer logs
      }
    }
    if (!matchedTransfer) {
      return { ok: false, status: 409, error: 'Confirmed receipt does not contain the expected Base Sepolia USDC Transfer event.' };
    }
    const { error: confirmErr } = await (service.rpc as any)('confirm_usdc_withdrawal', {
      p_withdrawal_id: authRow.related_withdrawal_id,
      p_tx_hash: txHash,
    });
    if (confirmErr) return { ok: false, status: 409, error: confirmErr.message };
  }

  await (service.from('wallet_tx_authorizations' as any) as any)
    .update({ status: 'confirmed', error_safe: null, updated_at: new Date().toISOString() })
    .eq('id', input.authorizationId);

  return { ok: true, status: 'confirmed', txHash, confirmations, required: MIN_DEPOSIT_CONFIRMATIONS };
}
