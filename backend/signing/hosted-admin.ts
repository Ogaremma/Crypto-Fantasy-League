import 'server-only';

import {
  getAddress,
  isAddress,
  keccak256,
  parseTransaction,
  recoverTransactionAddress,
  serializeTransaction,
  type Address,
  type Hex,
} from 'viem';
import { getSupabaseServiceClient } from '@backend/supabase/server';
import { createIntentRecord, getIntentByIdempotency, type ChainTxIntentRow } from '@backend/signing/intent-store';
import { redactSensitive, validateRelayerTxIntent } from '@backend/signing/policy';
import { planIntentTx } from '@backend/signing/worker/tx-planner';
import type { RelayerTxIntent, SignerRef } from '@backend/signing/types';
import type { CreateAdminTxIntentInput, ControlPlaneResult } from '@backend/signing/control-plane';
import {
  assertRpcIsBaseSepolia,
  createBaseSepoliaEscrowReadClient,
} from '@backend/escrow/client';
import {
  verifyAndConfirmEscrowSettlement,
  verifyAndLinkEscrowCompetition,
  verifyAndRecordAdminPrizeFunding,
  verifyAndRecordEscrowLifecycleTx,
} from '@backend/escrow/service';
import { getTurnkeyConfig, turnkeySignTransaction } from '@backend/wallet/turnkey';
import { assertTestnetOnly, getEscrowContractAddress, isSupabaseConfigured } from '@/lib/config';
import {
  BASE_SEPOLIA_CHAIN_ID,
  BASE_SEPOLIA_USDC_ADDRESS,
  DEPLOYED_BASE_SEPOLIA_ESCROW,
  MIN_DEPOSIT_CONFIRMATIONS,
} from '@/lib/custodial-usdc';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const HALF_SECP256K1_N = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n;
const MAX_FEE_PER_GAS_CAP = 10_000_000_000n;
const MAX_GAS_LIMIT = 2_000_000n;

const HOSTED_ADMIN_KINDS = new Set([
  'escrow_create_competition',
  'escrow_fund_prize_pool',
  'escrow_settle_competition',
  'escrow_cancel_competition',
  'escrow_claim_platform_fee',
  'erc20_approve',
]);

export function isHostedEscrowAdminControlPlaneEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.HOSTED_ESCROW_ADMIN_CONTROL_PLANE_ENABLED === 'true';
}

export function isHostedEscrowAdminSigningEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.HOSTED_ESCROW_ADMIN_SIGNING_ENABLED === 'true';
}

function resolveHostedEscrowAddress(): Address {
  const configured = getEscrowContractAddress();
  if (configured && configured.toLowerCase() !== DEPLOYED_BASE_SEPOLIA_ESCROW.toLowerCase()) {
    throw new Error('Configured COMPETITION_ESCROW_ADDRESS does not match deployed Base Sepolia escrow.');
  }
  return DEPLOYED_BASE_SEPOLIA_ESCROW;
}

function resolveAdminSignerAddress(env: NodeJS.ProcessEnv = process.env): Address {
  const raw = (env.TURNKEY_ESCROW_ADMIN_SIGNER_ADDRESS || '').trim();
  if (!isAddress(raw) || /^0x0{40}$/i.test(raw)) {
    throw new Error('TURNKEY_ESCROW_ADMIN_SIGNER_ADDRESS is not configured.');
  }
  return getAddress(raw);
}

function unixSeconds(iso: string | undefined, label: string): bigint {
  if (!iso) throw new Error(`${label} is required.`);
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) throw new Error(`Invalid ${label}.`);
  return BigInt(Math.floor(ms / 1000));
}

function toBaseUnits(v: string | number | bigint | null | undefined): bigint {
  if (typeof v === 'bigint') return v;
  if (typeof v === 'number' && (!Number.isInteger(v) || v < 0)) throw new Error('Invalid base-unit amount.');
  const s = String(v ?? '').trim();
  if (!/^\d+$/.test(s)) throw new Error('Invalid base-unit amount.');
  return BigInt(s);
}

/**
 * Creates an idempotent Base Sepolia (84532) `chain_tx_intents` row for platform escrow admin
 * operations without modifying the local-Anvil-only `backend/signing/control-plane.ts`.
 * Strictly fail-closed unless `HOSTED_ESCROW_ADMIN_CONTROL_PLANE_ENABLED === 'true'`.
 */
export async function createHostedAdminEscrowIntent(input: CreateAdminTxIntentInput): Promise<ControlPlaneResult> {
  try {
    if (!isSupabaseConfigured()) return { ok: false, error: 'Supabase is not configured.' };
    assertTestnetOnly('Hosted Base Sepolia escrow admin intent creation');
    if (!isHostedEscrowAdminControlPlaneEnabled()) {
      return { ok: false, code: 'HOSTED_CONTROL_PLANE_DISABLED', error: 'Hosted escrow admin control plane is disabled.' };
    }
    const escrowAddress = resolveHostedEscrowAddress();
    const role = input.requestedBy.role;
    if (role !== 'admin' && role !== 'super_admin' && role !== 'system') {
      return { ok: false, code: 'UNAUTHORIZED_ROLE', error: 'Unauthorized role.' };
    }
    if (input.kind === 'escrow_settle_competition' && role !== 'super_admin') {
      return { ok: false, code: 'UNAUTHORIZED_ROLE', error: 'Super admin role is required for settlement intents.' };
    }
    if (!UUID_RE.test(input.requestedBy.userId)) {
      return { ok: false, error: 'Invalid actor user id.' };
    }
    const competitionId = input.competitionId;
    if (!competitionId || !UUID_RE.test(competitionId)) {
      return { ok: false, error: 'Valid competitionId is required.' };
    }

    const base = {
      chainId: BASE_SEPOLIA_CHAIN_ID,
      requestedBy: { userId: input.requestedBy.userId, role },
      related: {
        competitionId,
        escrowCompetitionId: input.escrowCompetitionId != null ? String(input.escrowCompetitionId) : undefined,
      },
      metadata: { source: 'hosted_base_sepolia_admin_v1', reason: input.reason ?? null },
    } as const;

    let intent: RelayerTxIntent;
    if (input.kind === 'escrow_create_competition') {
      const name = (input.competitionName || '').trim();
      const frequency = Number(input.frequency);
      const minStake = toBaseUnits(input.minEntryStakeBaseUnits ?? input.entryFeeBaseUnits ?? '0');
      const maxStake = toBaseUnits(input.maxEntryStakeBaseUnits ?? input.entryFeeBaseUnits ?? '0');
      const maxParticipants = BigInt(Number(input.maxParticipants ?? 0));
      const regOpens = unixSeconds(input.registrationOpensAt, 'registrationOpensAt');
      const regCloses = unixSeconds(input.registrationClosesAt, 'registrationClosesAt');
      const starts = unixSeconds(input.competitionStartsAt, 'competitionStartsAt');
      const ends = unixSeconds(input.competitionEndsAt, 'competitionEndsAt');
      if (name.length < 3 || name.length > 80 || (frequency !== 0 && frequency !== 1) || maxStake < minStake || maxParticipants < 2n) {
        return { ok: false, error: 'Invalid competition creation parameters.' };
      }
      if (!(regOpens < regCloses && regCloses <= starts && starts < ends)) {
        return { ok: false, error: 'Invalid competition schedule.' };
      }
      const isFlexible = maxStake > minStake;
      const functionName = isFlexible ? 'createFlexibleStakeCompetition' : 'createCompetition';
      const args = isFlexible
        ? [name, frequency, minStake.toString(), maxStake.toString(), maxParticipants.toString(), regOpens.toString(), regCloses.toString(), starts.toString(), ends.toString()]
        : [name, frequency, minStake.toString(), maxParticipants.toString(), regOpens.toString(), regCloses.toString(), starts.toString(), ends.toString()];
      intent = {
        ...base,
        idempotencyKey: `hosted_escrow_create:${competitionId.toLowerCase()}:${escrowAddress.toLowerCase()}`,
        kind: 'escrow_create_competition',
        signerRef: { kind: 'platform_escrow_admin', role: 'COMPETITION_ADMIN_ROLE' } satisfies SignerRef,
        to: escrowAddress,
        expectedContractAddress: escrowAddress,
        functionName,
        args,
        valueWei: '0',
        expectedEvents: [{ name: 'CompetitionCreated', requiredArgs: { name } }],
      };
    } else if (input.kind === 'escrow_fund_prize_pool' || input.kind === 'erc20_approve') {
      const escrowCompId = toBaseUnits(input.escrowCompetitionId);
      const amount = toBaseUnits(input.amountBaseUnits);
      if (escrowCompId <= 0n || amount <= 0n) return { ok: false, error: 'Positive escrowCompetitionId and amount are required.' };
      intent =
        input.kind === 'erc20_approve'
          ? {
              ...base,
              idempotencyKey: `hosted_escrow_approve:${competitionId.toLowerCase()}:${escrowCompId}:${amount}`,
              kind: 'erc20_approve',
              signerRef: { kind: 'platform_escrow_admin', role: 'COMPETITION_ADMIN_ROLE' },
              to: BASE_SEPOLIA_USDC_ADDRESS,
              tokenAddress: BASE_SEPOLIA_USDC_ADDRESS,
              expectedContractAddress: BASE_SEPOLIA_USDC_ADDRESS,
              functionName: 'approve',
              args: [escrowAddress, amount.toString()],
              amountBaseUnits: amount,
              valueWei: '0',
              expectedEvents: [{ name: 'Approval', requiredArgs: { spender: escrowAddress.toLowerCase(), value: amount.toString() } }],
            }
          : {
              ...base,
              idempotencyKey: `hosted_escrow_fund:${competitionId.toLowerCase()}:${escrowCompId}:${amount}`,
              kind: 'escrow_fund_prize_pool',
              signerRef: { kind: 'platform_escrow_admin', role: 'COMPETITION_ADMIN_ROLE' },
              to: escrowAddress,
              expectedContractAddress: escrowAddress,
              functionName: 'fundPrizePool',
              args: [escrowCompId.toString(), amount.toString()],
              amountBaseUnits: amount,
              valueWei: '0',
              expectedEvents: [{ name: 'AdminPrizeContributed', requiredArgs: { competitionId: escrowCompId.toString(), amount: amount.toString() } }],
            };
    } else if (input.kind === 'escrow_settle_competition') {
      const escrowCompId = toBaseUnits(input.escrowCompetitionId);
      const winners = (input.winners || []).map((w) => getAddress(w));
      const amounts = (input.winnerAmountsBaseUnits || []).map((a) => toBaseUnits(a).toString());
      const cutoffTieCount = Number(input.cutoffTieCount ?? 0);
      const resultHash = (input.resultHash || '').trim().toLowerCase();
      if (escrowCompId <= 0n || winners.length === 0 || winners.length !== amounts.length || !/^0x[a-f0-9]{64}$/.test(resultHash)) {
        return { ok: false, error: 'Invalid settlement parameters.' };
      }
      intent = {
        ...base,
        idempotencyKey: `hosted_escrow_settle:${competitionId.toLowerCase()}:${resultHash}`,
        kind: 'escrow_settle_competition',
        signerRef: { kind: 'platform_escrow_admin', role: 'SETTLER_ROLE' },
        to: escrowAddress,
        expectedContractAddress: escrowAddress,
        functionName: 'settleCompetition',
        args: [escrowCompId.toString(), winners, amounts, String(cutoffTieCount), resultHash],
        valueWei: '0',
        expectedEvents: [{ name: 'CompetitionSettled', requiredArgs: { competitionId: escrowCompId.toString(), resultHash } }],
      };
    } else if (input.kind === 'escrow_cancel_competition') {
      const escrowCompId = toBaseUnits(input.escrowCompetitionId);
      if (escrowCompId <= 0n) return { ok: false, error: 'Positive escrowCompetitionId is required.' };
      intent = {
        ...base,
        idempotencyKey: `hosted_escrow_cancel:${competitionId.toLowerCase()}:${escrowCompId}`,
        kind: 'escrow_cancel_competition',
        signerRef: { kind: 'platform_escrow_admin', role: 'COMPETITION_ADMIN_ROLE' },
        to: escrowAddress,
        expectedContractAddress: escrowAddress,
        functionName: 'cancelCompetition',
        args: [escrowCompId.toString()],
        valueWei: '0',
        expectedEvents: [{ name: 'CompetitionCancelled', requiredArgs: { competitionId: escrowCompId.toString() } }],
      };
    } else if (input.kind === 'escrow_claim_platform_fee') {
      const escrowCompId = toBaseUnits(input.escrowCompetitionId);
      if (escrowCompId <= 0n) return { ok: false, error: 'Positive escrowCompetitionId is required.' };
      intent = {
        ...base,
        idempotencyKey: `hosted_escrow_fee:${competitionId.toLowerCase()}:${escrowCompId}`,
        kind: 'escrow_claim_platform_fee',
        signerRef: { kind: 'platform_escrow_admin', role: 'COMPETITION_ADMIN_ROLE' },
        to: escrowAddress,
        expectedContractAddress: escrowAddress,
        functionName: 'claimPlatformFee',
        args: [escrowCompId.toString()],
        valueWei: '0',
        expectedEvents: [{ name: 'PlatformFeeClaimed', requiredArgs: { competitionId: escrowCompId.toString() } }],
      };
    } else {
      return { ok: false, code: 'UNSUPPORTED_KIND', error: `Unsupported hosted admin intent kind: ${input.kind}` };
    }

    const existing = await getIntentByIdempotency(intent.idempotencyKey);
    if (existing) return { ok: true, intent: existing, created: false };

    const policyContext = {
      expectedChainId: BASE_SEPOLIA_CHAIN_ID,
      allowedChainIds: [BASE_SEPOLIA_CHAIN_ID],
      escrowAddress,
      usdcAddress: BASE_SEPOLIA_USDC_ADDRESS,
    };
    const pol = validateRelayerTxIntent(intent, policyContext);
    if (!pol.allowed) return { ok: false, code: pol.code ?? 'POLICY_REJECTED', error: pol.reason ?? 'Policy rejected.' };

    const row = await createIntentRecord(intent, { policyContext, confirmationsRequired: MIN_DEPOSIT_CONFIRMATIONS });
    return { ok: true, intent: row, created: true };
  } catch (err) {
    return { ok: false, error: redactSensitive(err instanceof Error ? err.message : String(err)) ?? 'Unable to create hosted admin intent.' };
  }
}

export async function verifyTurnkeySignedEip1559Tx(input: {
  expectedTx: {
    type: 'eip1559';
    chainId: number;
    nonce: number;
    gas: bigint;
    maxFeePerGas: bigint;
    maxPriorityFeePerGas: bigint;
    to: Address;
    data: Hex;
    value: bigint;
  };
  expectedSigner: Address;
  signedTransaction: Hex;
}): Promise<Hex> {
  if (!/^0x02(?:[0-9a-fA-F]{2})+$/.test(input.signedTransaction)) {
    throw new Error('Turnkey returned non-EIP-1559 signed transaction.');
  }
  const serialized = input.signedTransaction as `0x02${string}`;
  const { r, s, yParity } = parseTransaction(serialized);
  if (!r || !s || yParity === undefined || BigInt(s) > HALF_SECP256K1_N) {
    throw new Error('Turnkey returned non-canonical or high-s signature.');
  }
  if (serializeTransaction(input.expectedTx, { r, s, yParity }) !== serialized.toLowerCase()) {
    throw new Error('Turnkey signed transaction does not match expected unsigned transaction.');
  }
  const recovered = await recoverTransactionAddress({ serializedTransaction: serialized });
  if (recovered.toLowerCase() !== input.expectedSigner.toLowerCase()) {
    throw new Error('Turnkey signature sender does not match configured admin signer address.');
  }
  return keccak256(serialized);
}

function rowToRelayerIntent(row: ChainTxIntentRow): RelayerTxIntent {
  return {
    idempotencyKey: row.idempotency_key,
    chainId: row.chain_id,
    kind: row.kind as RelayerTxIntent['kind'],
    signerRef: { kind: 'platform_escrow_admin', role: (row.signer_role || 'COMPETITION_ADMIN_ROLE') as any },
    requestedBy: { userId: row.requested_by_user_id || '', role: row.requested_by_role as any },
    to: row.to_address as Address,
    tokenAddress: (row.token_address as Address | null) ?? undefined,
    expectedContractAddress: (row.expected_contract_address as Address | null) ?? undefined,
    functionName: row.function_name ?? undefined,
    args: Array.isArray(row.args_json) ? row.args_json : [],
    valueWei: row.value_wei,
    amountBaseUnits: row.amount_base_units ? BigInt(row.amount_base_units) : undefined,
    related: {
      competitionId: row.related_competition_id ?? undefined,
      escrowCompetitionId: row.related_escrow_competition_id ?? undefined,
    },
  };
}

/**
 * Signs and broadcasts a single `platform_escrow_admin` Base Sepolia intent using Turnkey's
 * sign-only `sign_transaction` API (zero EVM private keys in app), or reconciles an already
 * submitted tx hash once it reaches >= 12 confirmations.
 */
export async function executeHostedAdminIntentViaTurnkey(input: {
  intentId: string;
  workerId?: string;
  dryRun: boolean;
}): Promise<{ ok: true; status: string; txHash: string | null; dryRun: boolean } | { ok: false; status: number; error: string }> {
  try {
    if (!isSupabaseConfigured()) return { ok: false, status: 503, error: 'Supabase is not configured.' };
    assertTestnetOnly('Hosted Base Sepolia escrow admin signing');
    if (!isHostedEscrowAdminSigningEnabled()) {
      return { ok: false, status: 503, error: 'Hosted escrow admin signing is disabled.' };
    }
    if (!UUID_RE.test(input.intentId)) return { ok: false, status: 400, error: 'Invalid intentId.' };

    const cfg = getTurnkeyConfig();
    if (!cfg) return { ok: false, status: 503, error: 'Turnkey credentials are not configured.' };
    if (cfg.signLimitPerMonth <= 0) {
      return { ok: false, status: 503, error: 'Turnkey monthly signature cap is set to 0 (signing disabled).' };
    }

    const escrowAddress = resolveHostedEscrowAddress();
    const adminSigner = resolveAdminSignerAddress();
    const service = getSupabaseServiceClient();

    const { data: row, error: loadErr } = await (service.from('chain_tx_intents' as any) as any)
      .select('*')
      .eq('id', input.intentId)
      .maybeSingle();
    if (loadErr || !row) return { ok: false, status: 404, error: 'Intent not found.' };
    const intentRow = row as ChainTxIntentRow;

    if (intentRow.chain_id !== BASE_SEPOLIA_CHAIN_ID || intentRow.signer_ref_kind !== 'platform_escrow_admin' || !HOSTED_ADMIN_KINDS.has(intentRow.kind)) {
      return { ok: false, status: 400, error: 'Intent is not an eligible Base Sepolia escrow admin operation.' };
    }
    if (intentRow.status === 'confirmed') {
      return { ok: true, status: 'confirmed', txHash: intentRow.tx_hash, dryRun: input.dryRun };
    }

    const relayerIntent = rowToRelayerIntent(intentRow);
    const pol = validateRelayerTxIntent(relayerIntent, {
      expectedChainId: BASE_SEPOLIA_CHAIN_ID,
      allowedChainIds: [BASE_SEPOLIA_CHAIN_ID],
      escrowAddress,
      usdcAddress: BASE_SEPOLIA_USDC_ADDRESS,
    });
    if (!pol.allowed) return { ok: false, status: 400, error: pol.reason ?? 'Policy rejected.' };

    const client = createBaseSepoliaEscrowReadClient();
    await assertRpcIsBaseSepolia(client);

    // Resume/reconcile already submitted hash without re-signing.
    if (intentRow.tx_hash) {
      const existingHash = intentRow.tx_hash as Hex;
      let receipt;
      try {
        receipt = await client.getTransactionReceipt({ hash: existingHash });
      } catch {
        return { ok: true, status: 'submitted', txHash: existingHash, dryRun: input.dryRun };
      }
      const latest = await client.getBlockNumber();
      const confs = latest >= receipt.blockNumber ? Number(latest - receipt.blockNumber + 1n) : 0;
      if (receipt.status === 'reverted' && confs >= MIN_DEPOSIT_CONFIRMATIONS && !input.dryRun) {
        await (service.from('chain_tx_intents' as any) as any)
          .update({ status: 'failed', receipt_status: 'reverted', observed_confirmations: confs, failed_at: new Date().toISOString(), last_chain_error: 'reverted' })
          .eq('id', intentRow.id);
        return { ok: false, status: 409, error: 'Admin transaction reverted on Base Sepolia.' };
      }
      if (confs < MIN_DEPOSIT_CONFIRMATIONS) {
        return { ok: true, status: 'submitted', txHash: existingHash, dryRun: input.dryRun };
      }
      if (!input.dryRun && intentRow.related_competition_id && intentRow.requested_by_user_id) {
        const compId = intentRow.related_competition_id;
        const actor = intentRow.requested_by_user_id;
        const deps = { getEscrowAddress: () => escrowAddress, serviceClient: service };
        let rec: { ok: boolean; error?: string } = { ok: true };
        if (intentRow.kind === 'escrow_create_competition') rec = await verifyAndLinkEscrowCompetition({ competitionId: compId, txHash: existingHash, actorUserId: actor }, deps);
        else if (intentRow.kind === 'escrow_fund_prize_pool') rec = await verifyAndRecordAdminPrizeFunding({ competitionId: compId, txHash: existingHash, adminUserId: actor }, deps);
        else if (intentRow.kind === 'escrow_settle_competition') rec = await verifyAndConfirmEscrowSettlement({ competitionId: compId, txHash: existingHash, actorUserId: actor }, deps);
        else if (intentRow.kind === 'escrow_cancel_competition') rec = await verifyAndRecordEscrowLifecycleTx({ competitionId: compId, txHash: existingHash, actorUserId: actor, expectedType: 'cancel' }, deps);
        else if (intentRow.kind === 'escrow_claim_platform_fee') rec = await verifyAndRecordEscrowLifecycleTx({ competitionId: compId, txHash: existingHash, actorUserId: actor, expectedType: 'fee_claim' }, deps);
        if (!rec.ok) return { ok: false, status: 409, error: rec.error ?? 'Reconciliation failed.' };
        await (service.from('chain_tx_intents' as any) as any)
          .update({ status: 'confirmed', receipt_status: 'success', observed_confirmations: confs, block_number: Number(receipt.blockNumber), confirmed_at: new Date().toISOString() })
          .eq('id', intentRow.id);
      }
      return { ok: true, status: 'confirmed', txHash: existingHash, dryRun: input.dryRun };
    }

    if (!['pending', 'retryable_failed', 'claimed'].includes(intentRow.status)) {
      return { ok: false, status: 409, error: `Intent is not executable in status "${intentRow.status}".` };
    }

    // Enforce monthly Turnkey signature quota (free-tier cap protection).
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);
    const { count: usedThisMonth, error: countErr } = await (service.from('chain_tx_intent_events' as any) as any)
      .select('id', { count: 'exact', head: true })
      .eq('event_type', 'submitted')
      .contains('metadata_json', { signerProvider: 'turnkey' })
      .gte('created_at', monthStart.toISOString());
    if (countErr || (usedThisMonth ?? 0) >= cfg.signLimitPerMonth) {
      return { ok: false, status: 429, error: `Turnkey monthly signature limit reached (${usedThisMonth ?? 'unknown'}/${cfg.signLimitPerMonth}).` };
    }

    const planned = planIntentTx(relayerIntent);
    await client.call({ account: adminSigner, to: planned.to, data: planned.data, value: 0n });

    if (input.dryRun) {
      return { ok: true, status: 'dry_run_ok', txHash: null, dryRun: true };
    }

    const [nonce, fees, estGas] = await Promise.all([
      client.getTransactionCount({ address: adminSigner, blockTag: 'pending' }),
      client.estimateFeesPerGas(),
      client.estimateGas({ account: adminSigner, to: planned.to, data: planned.data, value: 0n }),
    ]);
    const gas = (estGas * 125n) / 100n > MAX_GAS_LIMIT ? MAX_GAS_LIMIT : (estGas * 125n) / 100n;
    const maxPriorityFeePerGas = (fees.maxPriorityFeePerGas ?? 1_000_000n) > MAX_FEE_PER_GAS_CAP ? MAX_FEE_PER_GAS_CAP : (fees.maxPriorityFeePerGas ?? 1_000_000n);
    const rawMaxFee = fees.maxFeePerGas ?? maxPriorityFeePerGas * 2n + 10_000_000n;
    const maxFeePerGas = rawMaxFee > MAX_FEE_PER_GAS_CAP ? MAX_FEE_PER_GAS_CAP : rawMaxFee;

    const unsignedTx = {
      type: 'eip1559' as const,
      chainId: BASE_SEPOLIA_CHAIN_ID,
      nonce,
      gas,
      maxFeePerGas,
      maxPriorityFeePerGas,
      to: planned.to,
      data: planned.data,
      value: 0n,
    };
    const unsignedHex = serializeTransaction(unsignedTx);

    const { signedTransaction, activityId } = await turnkeySignTransaction({
      cfg,
      signWith: adminSigner,
      unsignedTransactionHex: unsignedHex,
    });
    const verifiedHash = await verifyTurnkeySignedEip1559Tx({
      expectedTx: unsignedTx,
      expectedSigner: adminSigner,
      signedTransaction,
    });

    // Atomically bind tx_hash before broadcasting so concurrent invocations cannot double-submit.
    const workerId = input.workerId || 'hosted-turnkey-admin';
    const { data: bound, error: bindErr } = await (service.from('chain_tx_intents' as any) as any)
      .update({
        status: 'processing',
        claimed_by: workerId,
        signer_address: adminSigner.toLowerCase(),
        tx_hash: verifiedHash.toLowerCase(),
        nonce,
        updated_at: new Date().toISOString(),
      })
      .eq('id', intentRow.id)
      .is('tx_hash', null)
      .select('id')
      .maybeSingle();
    if (bindErr || !bound) {
      return { ok: false, status: 409, error: 'Intent was already bound by another worker.' };
    }

    const sentHash = await client.sendRawTransaction({ serializedTransaction: signedTransaction });
    if (sentHash.toLowerCase() !== verifiedHash.toLowerCase()) {
      throw new Error('RPC returned unexpected transaction hash.');
    }

    await (service.from('chain_tx_intents' as any) as any)
      .update({ status: 'submitted', submitted_at: new Date().toISOString(), updated_at: new Date().toISOString() })
      .eq('id', intentRow.id);
    await (service.from('chain_tx_intent_events' as any) as any).insert({
      intent_id: intentRow.id,
      event_type: 'submitted',
      actor_user_id: intentRow.requested_by_user_id,
      actor_role: intentRow.requested_by_role,
      old_status: intentRow.status,
      new_status: 'submitted',
      tx_hash: verifiedHash.toLowerCase(),
      message_safe: 'Signed via Turnkey and broadcast to Base Sepolia.',
      metadata_json: { signerProvider: 'turnkey', turnkeyActivityId: activityId, nonce },
    });

    return { ok: true, status: 'submitted', txHash: verifiedHash, dryRun: false };
  } catch (err) {
    return {
      ok: false,
      status: 500,
      error: redactSensitive(err instanceof Error ? err.message : String(err)) ?? 'Hosted admin signing failed.',
    };
  }
}
