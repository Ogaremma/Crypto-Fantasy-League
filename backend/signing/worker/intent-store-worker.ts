import { getWorkerSupabaseServiceClient } from './supabase';
import { redactSensitive } from '@backend/signing/policy';
import type { ChainTxIntentRow } from '@backend/signing/intent-store';

export type WorkerIntentRow = ChainTxIntentRow & {
  claimed_by?: string | null;
  claimed_at?: string | null;
  lease_expires_at?: string | null;
  last_heartbeat_at?: string | null;
  processing_started_at?: string | null;
  last_attempt_at?: string | null;
  attempt_count?: number;
  max_attempts?: number;
  next_retry_at?: string | null;
  submission_fingerprint?: string | null;
  last_chain_error?: string | null;
  observed_events_json?: unknown;
  expected_events_json?: unknown;
  metadata_json?: unknown;
  related_competition_id?: string | null;
  related_withdrawal_id?: string | null;
  related_escrow_competition_id?: string | null;
};

export interface WorkerStore {
  claimBatch(workerId: string, limit: number, leaseSeconds: number): Promise<WorkerIntentRow[]>;
  markProcessing(intentId: string, workerId: string, leaseSeconds: number): Promise<WorkerIntentRow>;
  markBlocked(intentId: string, workerId: string, code: string, message: string): Promise<void>;
  markSubmitted(intentId: string, workerId: string, patch: { txHash: string; signerAddress: string; submissionFingerprint: string }): Promise<void>;
  markReceiptObserved(intentId: string, workerId: string, patch: { txHash: string; receiptStatus: 'pending' | 'success' | 'reverted'; blockNumber?: bigint; observedConfirmations?: number; observedEventsJson?: unknown[] }): Promise<void>;
  markConfirmed(intentId: string, workerId: string, patch: { txHash: string; blockNumber?: bigint; observedConfirmations?: number; observedEventsJson?: unknown[] }): Promise<void>;
  markRetryableFailure(intentId: string, workerId: string, patch: { code: string; message: string; nextRetryAt?: string | null; txHash?: string | null }): Promise<void>;
  markTerminalFailure(intentId: string, workerId: string, patch: { code: string; message: string; txHash?: string | null }): Promise<void>;
  insertEvent(intentId: string, event: { eventType: string; actorRole?: string; oldStatus?: string | null; newStatus?: string | null; txHash?: string | null; messageSafe?: string | null; metadataJson?: unknown }): Promise<void>;
  getById(intentId: string): Promise<WorkerIntentRow | null>;
  rpcFinalizeWithdrawal?(withdrawalId: string, txHash: string): Promise<void>;
  rpcReleaseWithdrawal?(withdrawalId: string, reason: string): Promise<void>;
}

function safeMsg(msg: unknown): string {
  return redactSensitive(typeof msg === 'string' ? msg : String(msg)) ?? 'error';
}

export class SupabaseWorkerStore implements WorkerStore {
  constructor(private readonly service: any = getWorkerSupabaseServiceClient()) {}

  async claimBatch(workerId: string, limit: number, leaseSeconds: number): Promise<WorkerIntentRow[]> {
    const rpc = await this.service.rpc('claim_chain_tx_intents', {
      p_worker_id: workerId,
      p_limit: limit,
      p_lease_seconds: leaseSeconds,
    });
    if (!rpc.error) return (rpc.data ?? []) as WorkerIntentRow[];

    const msg = String(rpc.error.message || '');
    if (!msg.includes('Could not find the function') && !msg.includes('does not exist')) {
      throw new Error(safeMsg(rpc.error.message));
    }

    const nowIso = new Date().toISOString();
    const { data, error } = await this.service
      .from('chain_tx_intents')
      .select('*')
      .in('status', ['pending', 'retryable_failed'])
      .or(`next_retry_at.is.null,next_retry_at.lte.${nowIso}`)
      .order('created_at', { ascending: true })
      .limit(limit);
    if (error) throw new Error(safeMsg(error.message));

    const claimed: WorkerIntentRow[] = [];
    for (const row of (data ?? []) as WorkerIntentRow[]) {
      if ((row.attempt_count ?? 0) >= (row.max_attempts ?? 5)) continue;
      const { data: updated, error: upErr } = await this.service
        .from('chain_tx_intents')
        .update({
          status: 'claimed',
          claimed_by: workerId,
          claimed_at: nowIso,
          lease_expires_at: new Date(Date.now() + leaseSeconds * 1000).toISOString(),
          last_heartbeat_at: nowIso,
        })
        .eq('id', row.id)
        .in('status', ['pending', 'retryable_failed'])
        .select('*')
        .maybeSingle();
      if (!upErr && updated) claimed.push(updated as WorkerIntentRow);
    }
    return claimed;
  }

  async markProcessing(intentId: string, workerId: string, leaseSeconds: number): Promise<WorkerIntentRow> {
    const rpc = await this.service.rpc('mark_chain_tx_intent_processing', {
      p_intent_id: intentId,
      p_worker_id: workerId,
      p_lease_seconds: leaseSeconds,
    });
    if (!rpc.error && rpc.data) return rpc.data as WorkerIntentRow;

    const { data: existing, error: exErr } = await this.service.from('chain_tx_intents').select('*').eq('id', intentId).single();
    if (exErr || !existing) throw new Error(safeMsg(exErr?.message || 'intent not found'));
    if (existing.claimed_by && existing.claimed_by !== workerId) throw new Error('Intent not claim-owned by worker');
    const { data, error } = await this.service
      .from('chain_tx_intents')
      .update({
        status: 'processing',
        claimed_by: workerId,
        processing_started_at: existing.processing_started_at ?? new Date().toISOString(),
        last_heartbeat_at: new Date().toISOString(),
        lease_expires_at: new Date(Date.now() + leaseSeconds * 1000).toISOString(),
        attempt_count: (existing.attempt_count ?? 0) + 1,
        last_attempt_at: new Date().toISOString(),
      })
      .eq('id', intentId)
      .in('status', ['claimed', 'processing'])
      .select('*')
      .single();
    if (error) throw new Error(safeMsg(error.message));
    return data as WorkerIntentRow;
  }

  async markBlocked(intentId: string, _workerId: string, code: string, message: string): Promise<void> {
    await this.simpleUpdate(intentId, { status: 'blocked', last_error_code: code, last_error_safe: safeMsg(message) });
  }

  async markSubmitted(intentId: string, _workerId: string, patch: { txHash: string; signerAddress: string; submissionFingerprint: string }): Promise<void> {
    const base = {
      status: 'submitted',
      tx_hash: patch.txHash.toLowerCase(),
      signer_address: patch.signerAddress.toLowerCase(),
      submission_fingerprint: patch.submissionFingerprint,
      submitted_at: new Date().toISOString(),
      last_error_code: null,
      last_error_safe: null,
    };
    const { error } = await this.service.from('chain_tx_intents').update(base).eq('id', intentId);
    if (error) {
      const { submission_fingerprint: _omit, ...fallback } = base;
      const { error: e2 } = await this.service.from('chain_tx_intents').update(fallback).eq('id', intentId);
      if (e2) throw new Error(safeMsg(e2.message));
    }
  }

  async markReceiptObserved(intentId: string, _workerId: string, patch: { txHash: string; receiptStatus: 'pending' | 'success' | 'reverted'; blockNumber?: bigint; observedConfirmations?: number; observedEventsJson?: unknown[] }): Promise<void> {
    await this.simpleUpdate(intentId, {
      tx_hash: patch.txHash.toLowerCase(),
      receipt_status: patch.receiptStatus,
      block_number: patch.blockNumber !== undefined ? Number(patch.blockNumber) : null,
      observed_confirmations: patch.observedConfirmations ?? 0,
      observed_events_json: patch.observedEventsJson ?? [],
    });
  }

  async markConfirmed(intentId: string, _workerId: string, patch: { txHash: string; blockNumber?: bigint; observedConfirmations?: number; observedEventsJson?: unknown[] }): Promise<void> {
    await this.simpleUpdate(intentId, {
      status: 'confirmed',
      tx_hash: patch.txHash.toLowerCase(),
      receipt_status: 'success',
      block_number: patch.blockNumber !== undefined ? Number(patch.blockNumber) : null,
      observed_confirmations: patch.observedConfirmations ?? 0,
      observed_events_json: patch.observedEventsJson ?? [],
      confirmed_at: new Date().toISOString(),
      last_error_code: null,
      last_error_safe: null,
    });
  }

  async markRetryableFailure(intentId: string, _workerId: string, patch: { code: string; message: string; nextRetryAt?: string | null; txHash?: string | null }): Promise<void> {
    const update: Record<string, unknown> = {
      status: 'retryable_failed',
      last_error_code: patch.code,
      last_error_safe: safeMsg(patch.message),
      next_retry_at: patch.nextRetryAt ?? new Date(Date.now() + 15_000).toISOString(),
    };
    if (patch.txHash) update.tx_hash = patch.txHash.toLowerCase();
    await this.simpleUpdate(intentId, update);
  }

  async markTerminalFailure(intentId: string, _workerId: string, patch: { code: string; message: string; txHash?: string | null }): Promise<void> {
    const update: Record<string, unknown> = {
      status: 'failed',
      last_error_code: patch.code,
      last_error_safe: safeMsg(patch.message),
      failed_at: new Date().toISOString(),
    };
    if (patch.txHash) update.tx_hash = patch.txHash.toLowerCase();
    await this.simpleUpdate(intentId, update);
  }

  async insertEvent(intentId: string, event: { eventType: string; actorRole?: string; oldStatus?: string | null; newStatus?: string | null; txHash?: string | null; messageSafe?: string | null; metadataJson?: unknown }): Promise<void> {
    await this.service.from('chain_tx_intent_events').insert({
      intent_id: intentId,
      event_type: event.eventType,
      actor_role: event.actorRole ?? 'system',
      old_status: event.oldStatus ?? null,
      new_status: event.newStatus ?? null,
      tx_hash: event.txHash?.toLowerCase() ?? null,
      message_safe: event.messageSafe ? safeMsg(event.messageSafe) : null,
      metadata_json: event.metadataJson ?? {},
    });
  }

  async getById(intentId: string): Promise<WorkerIntentRow | null> {
    const { data, error } = await this.service.from('chain_tx_intents').select('*').eq('id', intentId).maybeSingle();
    if (error) throw new Error(safeMsg(error.message));
    return (data as WorkerIntentRow | null) ?? null;
  }

  async rpcFinalizeWithdrawal(withdrawalId: string, txHash: string): Promise<void> {
    const { error } = await this.service.rpc('confirm_usdc_withdrawal', { p_withdrawal_id: withdrawalId, p_tx_hash: txHash });
    if (error) throw new Error(safeMsg(error.message || error));
  }

  async rpcReleaseWithdrawal(withdrawalId: string, reason: string): Promise<void> {
    const { error } = await this.service.rpc('release_usdc_withdrawal_reservation', { p_withdrawal_id: withdrawalId, p_failure_reason: reason });
    if (error) throw new Error(safeMsg(error.message || error));
  }

  private async simpleUpdate(intentId: string, patch: Record<string, unknown>): Promise<void> {
    const { error } = await this.service.from('chain_tx_intents').update(patch).eq('id', intentId);
    if (!error) return;
    const msg = String(error.message || '');
    const optional = ['claimed_by', 'claimed_at', 'lease_expires_at', 'last_heartbeat_at', 'processing_started_at', 'last_attempt_at', 'submission_fingerprint', 'last_chain_error'];
    if (optional.some((c) => msg.includes(c))) {
      const cleaned = { ...patch };
      for (const c of optional) delete cleaned[c];
      if (cleaned.status === 'retryable_failed') cleaned.status = 'pending';
      const { error: e2 } = await this.service.from('chain_tx_intents').update(cleaned).eq('id', intentId);
      if (e2) throw new Error(safeMsg(e2.message));
      return;
    }
    if (msg.includes('chain_tx_intents_status_check') && patch.status === 'retryable_failed') {
      const { error: e2 } = await this.service.from('chain_tx_intents').update({ ...patch, status: 'pending' }).eq('id', intentId);
      if (e2) throw new Error(safeMsg(e2.message));
      return;
    }
    throw new Error(safeMsg(error.message));
  }
}
