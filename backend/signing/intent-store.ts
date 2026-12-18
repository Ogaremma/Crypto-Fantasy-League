import 'server-only';

import { getSupabaseServiceClient } from '@backend/supabase/server';
import { isSupabaseConfigured } from '@/lib/config';
import { validateRelayerTxIntent, redactSensitive, type PolicyContext } from './policy';
import type { RelayerTxIntent } from './types';

export interface ChainTxIntentRow {
  id: string;
  idempotency_key: string;
  kind: string;
  status: string;
  chain_id: number;
  signer_ref_kind: string;
  signer_role: string | null;
  signer_user_id: string | null;
  signer_wallet_account_id: string | null;
  signer_address: string | null;
  requested_by_user_id: string | null;
  requested_by_role: string;
  to_address: string;
  token_address: string | null;
  expected_contract_address: string | null;
  function_name: string | null;
  args_json: unknown;
  value_wei: string;
  amount_base_units: string | null;
  payload_hash: string;
  tx_hash: string | null;
  receipt_status: string | null;
  confirmations_required?: number | null;
  observed_confirmations?: number | null;
  related_competition_id?: string | null;
  related_withdrawal_id?: string | null;
  related_escrow_competition_id?: string | null;
  attempt_count?: number | null;
  max_attempts?: number | null;
  next_retry_at?: string | null;
  claimed_by?: string | null;
  submission_fingerprint?: string | null;
  submitted_at?: string | null;
  confirmed_at?: string | null;
  failed_at?: string | null;
  last_error_code: string | null;
  last_error_safe: string | null;
  created_at: string;
  updated_at: string;
}

function stableStringify(value: unknown): string {
  if (value === null || value === undefined) return JSON.stringify(value ?? null);
  if (typeof value === 'bigint') return JSON.stringify(value.toString());
  if (typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => JSON.stringify(k) + ':' + stableStringify(obj[k])).join(',')}}`;
}

function toHexHash(input: string): `0x${string}` {
  // Lightweight deterministic FNV-1a 64-bit x4 expansion for payload fingerprint (not cryptographic signing).
  let h1 = 0xcbf29ce484222325n;
  let h2 = 0x100000001b3n;
  const prime = 0x100000001b3n;
  const mod = 0xffffffffffffffffn;
  for (let i = 0; i < input.length; i++) {
    const c = BigInt(input.charCodeAt(i));
    h1 = ((h1 ^ c) * prime) & mod;
    h2 = ((h2 ^ (c + BigInt(i))) * 0x9e3779b185eb6b27n) & mod;
  }
  const part = (n: bigint) => n.toString(16).padStart(16, '0');
  return (`0x${part(h1)}${part(h2)}${part(h1 ^ h2)}${part((h1 + h2) & mod)}`) as `0x${string}`;
}

export function computeIntentPayloadHash(intent: RelayerTxIntent): `0x${string}` {
  return toHexHash(
    stableStringify({
      kind: intent.kind,
      chainId: intent.chainId,
      signerRef: intent.signerRef,
      to: intent.to.toLowerCase(),
      tokenAddress: intent.tokenAddress?.toLowerCase() ?? null,
      expectedContractAddress: intent.expectedContractAddress?.toLowerCase() ?? null,
      functionName: intent.functionName ?? null,
      args: intent.args ?? [],
      valueWei: intent.valueWei ?? '0',
      amountBaseUnits: intent.amountBaseUnits?.toString() ?? null,
      requestedBy: intent.requestedBy,
      related: intent.related ?? null,
      expectedEvents: intent.expectedEvents ?? [],
      metadata: intent.metadata ?? null,
    })
  );
}

export async function getIntentByIdempotency(idempotencyKey: string): Promise<ChainTxIntentRow | null> {
  if (!isSupabaseConfigured()) return null;
  const service = getSupabaseServiceClient();
  const { data, error } = await (service.from('chain_tx_intents' as any) as any)
    .select('*')
    .eq('idempotency_key', idempotencyKey.trim())
    .maybeSingle();
  if (error) throw new Error(redactSensitive(error.message) ?? 'Failed to load tx intent.');
  return (data as ChainTxIntentRow | null) ?? null;
}

export interface CreateIntentRecordOptions {
  policyContext?: PolicyContext;
  confirmationsRequired?: number;
}

export async function createIntentRecord(
  intent: RelayerTxIntent,
  options: CreateIntentRecordOptions = {}
): Promise<ChainTxIntentRow> {
  if (!isSupabaseConfigured()) {
    throw new Error('Supabase is not configured.');
  }
  const policy = validateRelayerTxIntent(intent, options.policyContext);
  if (!policy.allowed) {
    const err = new Error(policy.reason ?? 'Intent blocked by policy.');
    (err as Error & { code?: string }).code = policy.code ?? 'POLICY_REJECTED';
    throw err;
  }

  const service = getSupabaseServiceClient();
  const existing = await getIntentByIdempotency(intent.idempotencyKey);
  if (existing) return existing;

  const payloadHash = computeIntentPayloadHash(intent);
  const row: Record<string, unknown> = {
    idempotency_key: intent.idempotencyKey.trim(),
    kind: intent.kind,
    status: 'pending',
    chain_id: intent.chainId,
    signer_ref_kind: intent.signerRef.kind,
    signer_role: intent.signerRef.kind === 'platform_escrow_admin' ? intent.signerRef.role : null,
    signer_user_id: intent.signerRef.kind === 'user_participant' ? intent.signerRef.userId : null,
    signer_wallet_account_id: intent.signerRef.kind === 'user_participant' ? (intent.signerRef.walletAccountId ?? null) : null,
    signer_address: intent.signerRef.kind === 'user_participant' ? (intent.signerRef.expectedAddress?.toLowerCase() ?? null) : null,
    requested_by_user_id: intent.requestedBy.userId ?? null,
    requested_by_role: intent.requestedBy.role,
    to_address: intent.to.toLowerCase(),
    token_address: intent.tokenAddress?.toLowerCase() ?? null,
    expected_contract_address: (intent.expectedContractAddress ?? intent.to).toLowerCase(),
    function_name: intent.functionName ?? null,
    args_json: intent.args ?? [],
    value_wei: intent.valueWei ?? '0',
    amount_base_units: intent.amountBaseUnits?.toString() ?? null,
    payload_hash: payloadHash,
    expected_events_json: intent.expectedEvents ?? [],
    related_competition_id: intent.related?.competitionId ?? null,
    related_withdrawal_id: intent.related?.withdrawalId ?? null,
    related_escrow_competition_id: intent.related?.escrowCompetitionId ?? null,
    metadata_json: intent.metadata ?? {},
  };
  if (options.confirmationsRequired !== undefined) {
    row.confirmations_required = options.confirmationsRequired;
  }

  const { data, error } = await (service.from('chain_tx_intents' as any) as any)
    .insert(row)
    .select('*')
    .single();

  if (error) {
    // Race-safe idempotency: unique violation returns existing row.
    if ((error as { code?: string }).code === '23505') {
      const raced = await getIntentByIdempotency(intent.idempotencyKey);
      if (raced) return raced;
    }
    throw new Error(redactSensitive(error.message) ?? 'Failed to create tx intent.');
  }

  await (service.from('chain_tx_intent_events' as any) as any).insert({
    intent_id: (data as ChainTxIntentRow).id,
    event_type: 'created',
    actor_user_id: intent.requestedBy.userId ?? null,
    actor_role: intent.requestedBy.role,
    old_status: null,
    new_status: 'pending',
    message_safe: 'Intent created (fail-closed; no signing performed)',
    metadata_json: { kind: intent.kind, payloadHash },
  });

  return data as ChainTxIntentRow;
}

export async function getIntentById(intentId: string): Promise<ChainTxIntentRow | null> {
  if (!isSupabaseConfigured()) return null;
  const service = getSupabaseServiceClient();
  const { data, error } = await (service.from('chain_tx_intents' as any) as any)
    .select('*')
    .eq('id', intentId.trim())
    .maybeSingle();
  if (error) throw new Error(redactSensitive(error.message) ?? 'Failed to load tx intent.');
  return (data as ChainTxIntentRow | null) ?? null;
}

export async function requeueRetryableIntentRecord(input: {
  intentId: string;
  actorUserId: string;
  actorRole: 'admin' | 'super_admin' | 'system';
}): Promise<{ ok: true; intent: ChainTxIntentRow } | { ok: false; code: string; error: string }> {
  if (!isSupabaseConfigured()) {
    return { ok: false, code: 'SUPABASE_NOT_CONFIGURED', error: 'Supabase is not configured.' };
  }
  const existing = await getIntentById(input.intentId);
  if (!existing) {
    return { ok: false, code: 'NOT_FOUND', error: 'Transaction intent not found.' };
  }
  if (existing.tx_hash) {
    return {
      ok: false,
      code: 'TX_HASH_PRESENT',
      error: 'Cannot requeue an intent that already has a transaction hash; worker resumes existing hashes automatically without resubmission.',
    };
  }
  if (existing.status !== 'retryable_failed') {
    return {
      ok: false,
      code: 'NOT_RETRYABLE',
      error: `Only retryable_failed intents without a tx hash can be requeued (current status: ${existing.status}).`,
    };
  }
  const attempts = existing.attempt_count ?? 0;
  const maxAttempts = existing.max_attempts ?? 5;
  if (attempts >= maxAttempts) {
    return {
      ok: false,
      code: 'MAX_ATTEMPTS_REACHED',
      error: `Intent has already reached max attempts (${attempts}/${maxAttempts}).`,
    };
  }

  const service = getSupabaseServiceClient();
  const { data, error } = await (service.from('chain_tx_intents' as any) as any)
    .update({
      status: 'pending',
      next_retry_at: null,
      claimed_by: null,
      lease_expires_at: null,
    })
    .eq('id', input.intentId)
    .eq('status', 'retryable_failed')
    .is('tx_hash', null)
    .select('*')
    .maybeSingle();

  if (error) {
    return { ok: false, code: 'UPDATE_FAILED', error: redactSensitive(error.message) ?? 'Failed to requeue tx intent.' };
  }
  if (!data) {
    return { ok: false, code: 'CONCURRENT_CHANGE', error: 'Intent state changed before requeue completed.' };
  }

  await (service.from('chain_tx_intent_events' as any) as any).insert({
    intent_id: existing.id,
    event_type: 'retry_scheduled',
    actor_user_id: input.actorUserId,
    actor_role: input.actorRole,
    old_status: 'retryable_failed',
    new_status: 'pending',
    message_safe: 'Admin requeued retryable intent (no tx hash present; worker will reprocess)',
    metadata_json: { source: 'admin_control_plane_phase4_local_only' },
  });

  return { ok: true, intent: data as ChainTxIntentRow };
}
