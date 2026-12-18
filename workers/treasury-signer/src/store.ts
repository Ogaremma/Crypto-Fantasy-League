import { safeError } from './policy';
import type { IntentRow, StoreEventInput, TreasuryStore, WithdrawalRow } from './types';

type FetchImpl = typeof fetch;

const OPTIONAL_COLUMNS = [
  'claimed_by',
  'claimed_at',
  'lease_expires_at',
  'last_heartbeat_at',
  'processing_started_at',
  'last_attempt_at',
  'submission_fingerprint',
  'last_chain_error',
];

export class PostgrestStore implements TreasuryStore {
  constructor(
    private readonly supabaseUrl: string,
    private readonly serviceRoleKey: string,
    private readonly fetchImpl: FetchImpl = fetch
  ) {}

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return {
      apikey: this.serviceRoleKey,
      Authorization: `Bearer ${this.serviceRoleKey}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      ...extra,
    };
  }

  private async request(path: string, init: RequestInit = {}): Promise<any> {
    const res = await this.fetchImpl(`${this.supabaseUrl.replace(/\/$/, '')}/rest/v1${path}`, {
      ...init,
      headers: this.headers((init.headers as Record<string, string>) ?? {}),
    });
    const text = await res.text();
    let parsed: unknown = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    if (!res.ok) {
      const detail = typeof parsed === 'object' && parsed && 'message' in parsed
        ? String((parsed as { message: unknown }).message)
        : String(parsed ?? res.statusText);
      throw new Error(safeError(`Supabase ${res.status}: ${detail}`));
    }
    return parsed;
  }

  private async rpc(fn: string, args: Record<string, unknown>): Promise<any> {
    return this.request(`/rpc/${fn}`, { method: 'POST', body: JSON.stringify(args) });
  }

  private async patchIntent(intentId: string, patch: Record<string, unknown>): Promise<IntentRow | null> {
    const attempt = async (body: Record<string, unknown>) => {
      const data = await this.request(`/chain_tx_intents?id=eq.${encodeURIComponent(intentId)}`, {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify(body),
      });
      return Array.isArray(data) ? ((data[0] as IntentRow) ?? null) : null;
    };
    try {
      return await attempt(patch);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('chain_tx_intents_status_check') && patch.status === 'retryable_failed') {
        return attempt({ ...patch, status: 'pending' });
      }
      const optional = OPTIONAL_COLUMNS.filter((c) => msg.includes(c));
      if (optional.length === 0) throw err;
      const cleaned = { ...patch };
      for (const c of OPTIONAL_COLUMNS) delete cleaned[c];
      if (cleaned.status === 'retryable_failed') cleaned.status = 'pending';
      return attempt(cleaned);
    }
  }

  async claimBatch(workerId: string, limit: number, leaseSeconds: number): Promise<IntentRow[]> {
    const data = await this.rpc('claim_chain_tx_intents', {
      p_worker_id: workerId,
      p_limit: limit,
      p_lease_seconds: leaseSeconds,
    });
    if (!Array.isArray(data)) return [];
    return data as IntentRow[];
  }

  async markProcessing(intentId: string, workerId: string, leaseSeconds: number): Promise<IntentRow> {
    try {
      const data = await this.rpc('mark_chain_tx_intent_processing', {
        p_intent_id: intentId,
        p_worker_id: workerId,
        p_lease_seconds: leaseSeconds,
      });
      const row = Array.isArray(data) ? data[0] : data;
      if (row) return row as IntentRow;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!/could not find the function|does not exist/i.test(msg)) throw err;
    }
    const rows = await this.request(`/chain_tx_intents?id=eq.${encodeURIComponent(intentId)}&select=*`);
    const existing = Array.isArray(rows) ? (rows[0] as IntentRow | undefined) : undefined;
    if (!existing) throw new Error('Intent not found.');
    if (existing.claimed_by && existing.claimed_by !== workerId) {
      throw new Error('Intent not claim-owned by this worker.');
    }
    const nowIso = new Date().toISOString();
    const updated = await this.patchIntent(intentId, {
      status: 'processing',
      claimed_by: workerId,
      processing_started_at: (existing.processing_started_at as string | null) ?? nowIso,
      last_heartbeat_at: nowIso,
      lease_expires_at: new Date(Date.now() + leaseSeconds * 1000).toISOString(),
      attempt_count: (existing.attempt_count ?? 0) + 1,
      last_attempt_at: nowIso,
    });
    if (!updated) throw new Error('Failed to mark intent processing.');
    return updated;
  }

  async markBlocked(intentId: string, code: string, message: string): Promise<void> {
    await this.patchIntent(intentId, {
      status: 'blocked',
      last_error_code: code,
      last_error_safe: safeError(message),
    });
  }

  async bindTransfer(
    intentId: string,
    patch: { txHash: string; signerAddress: string; submissionFingerprint: string; workerId: string; recipient: string; amount: bigint }
  ): Promise<void> {
    await this.rpc('bind_treasury_transfer', {
      p_intent: intentId, p_worker: patch.workerId, p_hash: patch.txHash,
      p_signer: patch.signerAddress, p_fingerprint: patch.submissionFingerprint,
      p_recipient: patch.recipient, p_amount: patch.amount.toString(),
    });
  }

  async markReceiptObserved(
    intentId: string,
    patch: {
      txHash: string;
      receiptStatus: 'pending' | 'success' | 'reverted';
      blockNumber?: bigint;
      observedConfirmations?: number;
    }
  ): Promise<void> {
    await this.patchIntent(intentId, {
      tx_hash: patch.txHash.toLowerCase(),
      receipt_status: patch.receiptStatus,
      block_number: patch.blockNumber !== undefined ? Number(patch.blockNumber) : null,
      observed_confirmations: patch.observedConfirmations ?? 0,
    });
  }

  async markConfirmed(
    intentId: string,
    patch: { txHash: string; blockNumber?: bigint; observedConfirmations?: number }
  ): Promise<void> {
    await this.patchIntent(intentId, {
      status: 'confirmed',
      tx_hash: patch.txHash.toLowerCase(),
      receipt_status: 'success',
      block_number: patch.blockNumber !== undefined ? Number(patch.blockNumber) : null,
      observed_confirmations: patch.observedConfirmations ?? 0,
      confirmed_at: new Date().toISOString(),
      last_error_code: null,
      last_error_safe: null,
    });
  }

  async markRetryableFailure(
    intentId: string,
    patch: { code: string; message: string; nextRetryAt?: string | null; txHash?: string | null }
  ): Promise<void> {
    await this.patchIntent(intentId, {
      status: 'retryable_failed',
      last_error_code: patch.code,
      last_error_safe: safeError(patch.message),
      next_retry_at: patch.nextRetryAt ?? new Date(Date.now() + 15_000).toISOString(),
      ...(patch.txHash ? { tx_hash: patch.txHash.toLowerCase() } : {}),
    });
  }

  async markTerminalFailure(
    intentId: string,
    patch: { code: string; message: string; txHash?: string | null }
  ): Promise<void> {
    await this.patchIntent(intentId, {
      status: 'failed',
      last_error_code: patch.code,
      last_error_safe: safeError(patch.message),
      failed_at: new Date().toISOString(),
      ...(patch.txHash ? { tx_hash: patch.txHash.toLowerCase() } : {}),
    });
  }

  async insertEvent(intentId: string, event: StoreEventInput): Promise<void> {
    try {
      await this.request('/chain_tx_intent_events', {
        method: 'POST',
        body: JSON.stringify({
          intent_id: intentId,
          event_type: event.eventType,
          actor_role: 'system',
          old_status: event.oldStatus ?? null,
          new_status: event.newStatus ?? null,
          tx_hash: event.txHash ? event.txHash.toLowerCase() : null,
          message_safe: event.messageSafe ? safeError(event.messageSafe) : null,
          metadata_json: event.metadataJson ?? {},
        }),
      });
    } catch {
      // Audit row failure must not change funds state; the intent row still records outcome.
    }
  }

  async getWithdrawal(withdrawalId: string): Promise<WithdrawalRow | null> {
    const rows = await this.request(
      `/usdc_withdrawals?id=eq.${encodeURIComponent(withdrawalId)}&select=id,user_id,destination_address,amount_base_units,chain_id,status,tx_hash`
    );
    return Array.isArray(rows) ? ((rows[0] as WithdrawalRow) ?? null) : null;
  }

  async finalizeWithdrawal(withdrawalId: string, txHash: string): Promise<void> {
    await this.rpc('confirm_usdc_withdrawal', {
      p_withdrawal_id: withdrawalId,
      p_tx_hash: txHash,
    });
  }

  async releaseWithdrawal(withdrawalId: string, reason: string): Promise<void> {
    await this.rpc('release_usdc_withdrawal_reservation', {
      p_withdrawal_id: withdrawalId,
      p_failure_reason: safeError(reason),
    });
  }
}
