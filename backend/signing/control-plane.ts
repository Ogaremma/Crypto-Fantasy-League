import 'server-only';

import { getAddress, isAddress } from 'viem';
import {
  createIntentRecord,
  getIntentByIdempotency,
  requeueRetryableIntentRecord,
  type ChainTxIntentRow,
} from '@backend/signing/intent-store';
import { validateRelayerTxIntent, redactSensitive } from '@backend/signing/policy';
import type { ChainTxIntentKind, RelayerTxIntent, SignerRef } from '@backend/signing/types';
import { getEscrowContractAddress } from '@/lib/config';
import { BASE_SEPOLIA_USDC_ADDRESS } from '@/lib/custodial-usdc';

export type ControlPlaneRole = 'admin' | 'super_admin' | 'system';

export interface CreateAdminTxIntentInput {
  kind: ChainTxIntentKind;
  requestedBy: { userId: string; role: ControlPlaneRole };
  competitionId?: string;
  escrowCompetitionId?: string | number | bigint | null;
  amountBaseUnits?: string | bigint | null;
  reason?: string;
  // operation-specific fields
  competitionName?: string;
  frequency?: number; // 0 daily,1 weekly
  entryFeeBaseUnits?: string | bigint;
  minEntryStakeBaseUnits?: string | bigint;
  maxEntryStakeBaseUnits?: string | bigint;
  maxParticipants?: number;
  registrationOpensAt?: string;
  registrationClosesAt?: string;
  competitionStartsAt?: string;
  competitionEndsAt?: string;
  winners?: string[];
  winnerAmountsBaseUnits?: Array<string | bigint>;
  cutoffTieCount?: number;
  resultHash?: string;
}

export interface ControlPlaneResult {
  ok: boolean;
  intent?: ChainTxIntentRow;
  created?: boolean;
  error?: string;
  code?: string;
}

const LOCAL_ALLOWED_CHAIN_IDS = new Set([31337, 1337]);

function requireLocalControlPlaneEnv(env: Record<string, string | undefined> = process.env): { chainId: number; escrowAddress: `0x${string}`; usdcAddress: `0x${string}` } {
  // Hard safety: admin UI control plane may only create intents for local Anvil execution in Phase 4.
  // Never Base Sepolia/Mainnet, never remote execution, never Vercel Preview/Production.
  const appEnv = (env.APP_ENV || '').toLowerCase();
  const nodeEnv = (env.NODE_ENV || '').toLowerCase();
  if (nodeEnv === 'production' || appEnv === 'production' || appEnv === 'staging' || env.VERCEL || env.VERCEL_ENV) {
    throw new Error('Admin tx-intent control plane is disabled outside local development.');
  }
  if (env.SIGNING_CONTROL_PLANE_ALLOW_LOCAL !== 'true') {
    throw new Error('SIGNING_CONTROL_PLANE_ALLOW_LOCAL=true is required for local-only tx intent initiation.');
  }
  const chainId = Number(env.SIGNING_WORKER_CHAIN_ID || env.NEXT_PUBLIC_CHAIN_ID || '0');
  // Base Sepolia chainId is allowed only when the configured RPC is loopback, because
  // every chain_tx_intents row is constrained to 84532 by the database schema.
  const rpcUrl = env.SIGNING_WORKER_RPC_URL || env.BASE_SEPOLIA_RPC_URL || '';
  let localRpc = false;
  try {
    localRpc = ['127.0.0.1', 'localhost', '::1'].includes(new URL(rpcUrl).hostname);
  } catch {
    localRpc = false;
  }
  const allowedChainIds = new Set(LOCAL_ALLOWED_CHAIN_IDS);
  if (localRpc) allowedChainIds.add(84532);
  if (!allowedChainIds.has(chainId)) {
    throw new Error('Control plane is local-Anvil only (chainId 31337/1337, or 84532 with a loopback RPC). Real-network intent creation is disabled.');
  }
  const escrowAddressRaw = env.SIGNING_WORKER_ESCROW_ADDRESS || env.COMPETITION_ESCROW_ADDRESS || env.NEXT_PUBLIC_COMPETITION_ESCROW_ADDRESS || getEscrowContractAddress() || '';
  if (!isAddress(escrowAddressRaw) || /^0x0{40}$/i.test(escrowAddressRaw)) {
    throw new Error('Configured escrow address is missing/invalid for local control plane.');
  }
  const usdcAddressRaw = env.SIGNING_WORKER_USDC_ADDRESS || BASE_SEPOLIA_USDC_ADDRESS;
  if (!isAddress(usdcAddressRaw) || /^0x0{40}$/i.test(usdcAddressRaw)) {
    throw new Error('Configured USDC address is missing/invalid for local control plane.');
  }
  return {
    chainId,
    escrowAddress: getAddress(escrowAddressRaw),
    usdcAddress: getAddress(usdcAddressRaw),
  };
}

/**
 * Returns true ONLY when the local-Anvil-only Phase 4 control plane is explicitly enabled
 * in a non-Vercel, non-production, non-staging local environment. Always false in Preview/Production.
 */
export function isLocalControlPlaneEnabled(env: Record<string, string | undefined> = process.env): boolean {
  try {
    requireLocalControlPlaneEnv(env);
    return true;
  } catch {
    return false;
  }
}

function toBaseUnits(v: string | bigint | null | undefined): bigint | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  if (typeof v === 'bigint') return v;
  const s = String(v).trim();
  if (!/^\d+$/.test(s)) throw new Error('Invalid base-unit amount.');
  return BigInt(s);
}

function requireUuid(id: string | undefined, label: string): string {
  const v = (id || '').trim();
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v)) {
    throw new Error(`Invalid ${label}.`);
  }
  return v;
}

function requireEscrowCompetitionId(v: string | number | bigint | null | undefined): bigint {
  if (v === null || v === undefined || v === '') throw new Error('Escrow competition id is required.');
  const n = typeof v === 'bigint' ? v : BigInt(String(v));
  if (n <= 0n) throw new Error('Escrow competition id must be positive.');
  return n;
}

function unixSeconds(iso: string | undefined, label: string): bigint {
  if (!iso) throw new Error(`${label} is required.`);
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) throw new Error(`Invalid ${label}.`);
  return BigInt(Math.floor(ms / 1000));
}

function makeIdempotencyKey(kind: ChainTxIntentKind, parts: Array<string | number | bigint | null | undefined>): string {
  const norm = parts.map((p) => (p === null || p === undefined ? '' : String(p).trim().toLowerCase())).join('|');
  // deterministic and readable; worker/policy requires >=8 chars
  return `${kind}:${norm}`;
}

function makeIntent(input: CreateAdminTxIntentInput): RelayerTxIntent {
  const { chainId, escrowAddress, usdcAddress } = requireLocalControlPlaneEnv();
  const role = input.requestedBy.role;
  if (role !== 'admin' && role !== 'super_admin' && role !== 'system') {
    throw new Error('Unauthorized role.');
  }
  const requestedBy = { userId: requireUuid(input.requestedBy.userId, 'actor user id'), role };
  const competitionId = input.competitionId ? requireUuid(input.competitionId, 'competition id') : undefined;

  const base = {
    chainId,
    requestedBy,
    related: {
      competitionId,
      escrowCompetitionId: input.escrowCompetitionId !== null && input.escrowCompetitionId !== undefined ? String(input.escrowCompetitionId) : undefined,
    },
    metadata: {
      source: 'admin_control_plane_phase4_local_only',
      localOnly: true,
      reason: input.reason ?? null,
    },
  } as const;

  switch (input.kind) {
    case 'escrow_create_competition': {
      if (!competitionId) throw new Error('Competition id is required.');
      const name = (input.competitionName || '').trim();
      if (name.length < 3 || name.length > 80) throw new Error('Competition name is invalid.');
      const frequency = Number(input.frequency);
      if (frequency !== 0 && frequency !== 1) throw new Error('Frequency is invalid.');
      const minStake = toBaseUnits(input.minEntryStakeBaseUnits ?? input.entryFeeBaseUnits ?? '0');
      const maxStake = toBaseUnits(input.maxEntryStakeBaseUnits ?? input.entryFeeBaseUnits ?? '0');
      const maxParticipants = BigInt(Number(input.maxParticipants ?? 0));
      if (minStake === undefined || maxStake === undefined) throw new Error('Stake bounds are required.');
      if (minStake < 0n || maxStake < 0n || maxStake < minStake) throw new Error('Stake bounds are invalid.');
      if (maxParticipants < 2n || maxParticipants > 100000n) throw new Error('maxParticipants is invalid.');
      const regOpens = unixSeconds(input.registrationOpensAt, 'registrationOpensAt');
      const regCloses = unixSeconds(input.registrationClosesAt, 'registrationClosesAt');
      const starts = unixSeconds(input.competitionStartsAt, 'competitionStartsAt');
      const ends = unixSeconds(input.competitionEndsAt, 'competitionEndsAt');
      if (!(regOpens < regCloses && regCloses <= starts && starts < ends)) throw new Error('Competition schedule is invalid.');
      const isFlexible = maxStake > minStake;
      const functionName = isFlexible ? 'createFlexibleStakeCompetition' : 'createCompetition';
      const args = isFlexible
        ? [name, frequency, minStake.toString(), maxStake.toString(), maxParticipants.toString(), regOpens.toString(), regCloses.toString(), starts.toString(), ends.toString()]
        : [name, frequency, minStake.toString(), maxParticipants.toString(), regOpens.toString(), regCloses.toString(), starts.toString(), ends.toString()];
      return {
        ...base,
        idempotencyKey: makeIdempotencyKey(input.kind, [competitionId, chainId, escrowAddress, functionName, name, frequency, minStake.toString(), maxStake.toString(), maxParticipants.toString(), regOpens.toString(), regCloses.toString(), starts.toString(), ends.toString()]),
        kind: input.kind,
        signerRef: { kind: 'platform_escrow_admin', role: 'COMPETITION_ADMIN_ROLE' } satisfies SignerRef,
        to: escrowAddress,
        expectedContractAddress: escrowAddress,
        functionName,
        args,
        valueWei: '0',
        expectedEvents: [{ name: 'CompetitionCreated', requiredArgs: { name } }],
      };
    }
    case 'escrow_fund_prize_pool': {
      if (!competitionId) throw new Error('Competition id is required.');
      const escrowCompetitionId = requireEscrowCompetitionId(input.escrowCompetitionId);
      const amount = toBaseUnits(input.amountBaseUnits);
      if (!amount || amount <= 0n) throw new Error('Funding amount must be a positive base-unit integer.');
      return {
        ...base,
        idempotencyKey: makeIdempotencyKey(input.kind, [competitionId, escrowCompetitionId.toString(), amount.toString(), chainId, escrowAddress]),
        kind: input.kind,
        signerRef: { kind: 'platform_escrow_admin', role: 'COMPETITION_ADMIN_ROLE' },
        to: escrowAddress,
        expectedContractAddress: escrowAddress,
        functionName: 'fundPrizePool',
        args: [escrowCompetitionId.toString(), amount.toString()],
        amountBaseUnits: amount,
        valueWei: '0',
        expectedEvents: [{ name: 'AdminPrizeContributed', requiredArgs: { competitionId: escrowCompetitionId.toString(), amount: amount.toString() } }],
      };
    }
    case 'escrow_settle_competition': {
      if (!competitionId) throw new Error('Competition id is required.');
      const escrowCompetitionId = requireEscrowCompetitionId(input.escrowCompetitionId);
      const winners = (input.winners || []).map((w) => getAddress(w));
      if (winners.length === 0) throw new Error('Settlement winners are required.');
      const amounts = (input.winnerAmountsBaseUnits || []).map((a) => {
        const n = toBaseUnits(a);
        if (n === undefined || n < 0n) throw new Error('Invalid settlement amount.');
        return n.toString();
      });
      if (amounts.length !== winners.length) throw new Error('Winner/amount length mismatch.');
      if (amounts.every((a) => a === '0')) throw new Error('Settlement amounts cannot all be zero.');
      const cutoffTieCount = Number(input.cutoffTieCount ?? 0);
      if (!Number.isInteger(cutoffTieCount) || cutoffTieCount < 0) throw new Error('cutoffTieCount is invalid.');
      const resultHash = (input.resultHash || '').trim();
      if (!/^0x[a-fA-F0-9]{64}$/.test(resultHash)) throw new Error('resultHash is required.');
      return {
        ...base,
        idempotencyKey: makeIdempotencyKey(input.kind, [competitionId, escrowCompetitionId.toString(), resultHash.toLowerCase(), chainId, escrowAddress]),
        kind: input.kind,
        signerRef: { kind: 'platform_escrow_admin', role: 'SETTLER_ROLE' },
        to: escrowAddress,
        expectedContractAddress: escrowAddress,
        functionName: 'settleCompetition',
        args: [escrowCompetitionId.toString(), winners, amounts, String(cutoffTieCount), resultHash.toLowerCase()],
        valueWei: '0',
        expectedEvents: [{ name: 'CompetitionSettled', requiredArgs: { competitionId: escrowCompetitionId.toString(), resultHash: resultHash.toLowerCase() } }],
      };
    }
    case 'escrow_cancel_competition': {
      if (!competitionId) throw new Error('Competition id is required.');
      const escrowCompetitionId = requireEscrowCompetitionId(input.escrowCompetitionId);
      return {
        ...base,
        idempotencyKey: makeIdempotencyKey(input.kind, [competitionId, escrowCompetitionId.toString(), chainId, escrowAddress]),
        kind: input.kind,
        signerRef: { kind: 'platform_escrow_admin', role: 'COMPETITION_ADMIN_ROLE' },
        to: escrowAddress,
        expectedContractAddress: escrowAddress,
        functionName: 'cancelCompetition',
        args: [escrowCompetitionId.toString()],
        valueWei: '0',
        expectedEvents: [{ name: 'CompetitionCancelled', requiredArgs: { competitionId: escrowCompetitionId.toString() } }],
      };
    }
    case 'escrow_claim_platform_fee': {
      if (!competitionId) throw new Error('Competition id is required.');
      const escrowCompetitionId = requireEscrowCompetitionId(input.escrowCompetitionId);
      return {
        ...base,
        idempotencyKey: makeIdempotencyKey(input.kind, [competitionId, escrowCompetitionId.toString(), chainId, escrowAddress]),
        kind: input.kind,
        signerRef: { kind: 'platform_escrow_admin', role: 'COMPETITION_ADMIN_ROLE' },
        to: escrowAddress,
        expectedContractAddress: escrowAddress,
        functionName: 'claimPlatformFee',
        args: [escrowCompetitionId.toString()],
        valueWei: '0',
        expectedEvents: [{ name: 'PlatformFeeClaimed', requiredArgs: { competitionId: escrowCompetitionId.toString() } }],
      };
    }
    case 'escrow_refund_entry':
    case 'escrow_claim_prize':
    case 'escrow_enter_competition':
    case 'erc20_approve':
    case 'usdc_transfer':
      throw new Error(`Intent kind ${input.kind} is not an admin control-plane operation (or requires user/self-custodied signing).`);
    default:
      throw new Error(`Unsupported admin tx intent kind: ${input.kind}`);
  }
}

export async function createAdminChainTxIntent(input: CreateAdminTxIntentInput): Promise<ControlPlaneResult> {
  try {
    const intent = makeIntent(input);
    // Base Sepolia intents are only reachable through requireLocalControlPlaneEnv's
    // loopback-RPC gate; Base Mainnet and other real networks stay hard-denied.
    if (intent.chainId === 8453) {
      return { ok: false, code: 'REAL_NETWORK_DISABLED', error: 'Real-network tx intent creation is disabled.' };
    }
    const existing = await getIntentByIdempotency(intent.idempotencyKey);
    if (existing) {
      return { ok: true, intent: existing, created: false };
    }
    // validate against local chain explicitly; policy still enforces allowlists.
    const { chainId, escrowAddress, usdcAddress } = requireLocalControlPlaneEnv();
    const policyContext = {
      expectedChainId: chainId,
      allowedChainIds: [chainId],
      escrowAddress,
      usdcAddress,
      allowLocalWorker: true,
    };
    const pol = validateRelayerTxIntent(intent, policyContext);
    if (!pol.allowed) {
      return { ok: false, code: pol.code ?? 'POLICY_REJECTED', error: pol.reason ?? 'Intent rejected by policy.' };
    }
    const row = await createIntentRecord(intent, {
      policyContext,
      confirmationsRequired: 12,
    });
    return { ok: true, intent: row, created: true };
  } catch (e) {
    return { ok: false, error: redactSensitive(e instanceof Error ? e.message : String(e)) ?? 'Unable to create tx intent.' };
  }
}

export async function requeueRetryableAdminTxIntent(input: {
  intentId: string;
  requestedBy: { userId: string; role: ControlPlaneRole };
}): Promise<ControlPlaneResult> {
  try {
    requireLocalControlPlaneEnv();
    const role = input.requestedBy.role;
    if (role !== 'admin' && role !== 'super_admin' && role !== 'system') {
      return { ok: false, code: 'UNAUTHORIZED_ROLE', error: 'Unauthorized role.' };
    }
    const actorUserId = requireUuid(input.requestedBy.userId, 'actor user id');
    const intentId = requireUuid(input.intentId, 'intent id');
    const res = await requeueRetryableIntentRecord({
      intentId,
      actorUserId,
      actorRole: role,
    });
    if (!res.ok) {
      return { ok: false, code: res.code, error: res.error };
    }
    return { ok: true, intent: res.intent, created: false };
  } catch (e) {
    return {
      ok: false,
      error: redactSensitive(e instanceof Error ? e.message : String(e)) ?? 'Unable to requeue tx intent.',
    };
  }
}
