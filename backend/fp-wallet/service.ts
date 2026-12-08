import 'server-only';

import { getSupabaseServerClient, getSupabaseServiceClient } from '@backend/supabase/server';
import { isSupabaseConfigured } from '@/lib/config';
import { authorizeFpReward, isValidAuthenticatedUserId } from '@/lib/admin-auth';
import type { AppRole } from '@shared/auth/roles';
import type { FpLedgerEntryType } from '@/lib/fp-ledger';

export interface FpWalletLedgerRow {
  id: string;
  userId: string;
  entryType: FpLedgerEntryType;
  delta: number;
  balanceAfter: number;
  reason: string;
  idempotencyKey: string;
  actorId: string | null;
  competitionId: string | null;
  createdAt: string;
  metadata: Record<string, unknown>;
}

export interface FpWalletSnapshot {
  configured: boolean;
  userId: string | null;
  balance: number;
  entries: FpWalletLedgerRow[];
  error: string | null;
}

function mapLedgerRow(row: any): FpWalletLedgerRow {
  return {
    id: String(row.id),
    userId: String(row.user_id ?? row.userId ?? ''),
    entryType: (row.entry_type ?? row.entryType) as FpLedgerEntryType,
    delta: Number(row.delta),
    balanceAfter: Number(row.balance_after ?? row.balanceAfter),
    reason: String(row.reason ?? ''),
    idempotencyKey: String(row.idempotency_key ?? row.idempotencyKey ?? ''),
    actorId: row.actor_id ?? row.actorId ?? null,
    competitionId: row.competition_id ?? row.competitionId ?? null,
    createdAt: String(row.created_at ?? row.createdAt ?? ''),
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
  };
}

/**
 * Loads the current authenticated user's Fantasy Points (FP) wallet & ledger.
 * Strictly separate from Performance Points (`points_wallets`) and USDC.
 * Calls `get_my_fp_wallet()` which initializes the 700 FP starting grant exactly once.
 */
export async function loadFpWalletForCurrentUser(): Promise<FpWalletSnapshot> {
  if (!isSupabaseConfigured()) {
    return { configured: false, userId: null, balance: 0, entries: [], error: 'Supabase is not configured.' };
  }

  const supabase = await getSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) {
    return { configured: true, userId: null, balance: 0, entries: [], error: 'Authentication required.' };
  }

  const { data, error } = await (supabase.rpc as any)('get_my_fp_wallet');
  if (error) {
    return {
      configured: true,
      userId: user.id,
      balance: 700,
      entries: [],
      error: `Failed to load FP wallet: ${error.message}`,
    };
  }

  const entries = Array.isArray(data?.entries) ? data.entries.map(mapLedgerRow) : [];
  return {
    configured: true,
    userId: user.id,
    balance: typeof data?.balance === 'number' ? data.balance : 700,
    entries,
    error: null,
  };
}

/**
 * Service-role atomic FP ledger mutation (earned, lost, spent, refund, adjustment).
 * Never callable directly by ordinary users.
 */
export async function applyServerFpLedgerEntry(input: {
  userId: string;
  entryType: Exclude<FpLedgerEntryType, 'starting_grant'>;
  delta: number;
  reason: string;
  idempotencyKey: string;
  actorId?: string | null;
  competitionId?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<{ ok: true; entry: FpWalletLedgerRow } | { ok: false; error: string }> {
  if (!isValidAuthenticatedUserId(input.userId)) {
    return { ok: false, error: 'Valid recipient user UUID is required.' };
  }

  try {
    const service = getSupabaseServiceClient();
    const { data, error } = await (service.rpc as any)('apply_fp_ledger_entry', {
      p_user_id: input.userId,
      p_entry_type: input.entryType,
      p_delta: input.delta,
      p_reason: input.reason,
      p_idempotency_key: input.idempotencyKey,
      p_actor_id: input.actorId ?? null,
      p_competition_id: input.competitionId ?? null,
      p_metadata: input.metadata ?? {},
    });
    if (error || !data) {
      return { ok: false, error: error?.message ?? 'Unable to record FP ledger entry.' };
    }
    return { ok: true, entry: mapLedgerRow(data) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unable to record FP ledger entry.' };
  }
}

export interface AdminFpRecipientLookup {
  id: string;
  username: string | null;
  displayName: string | null;
  role: AppRole;
  status: string;
  fpBalance: number;
  hasFpWallet: boolean;
}

/**
 * Looks up a user by authenticated account UUID for the admin FP reward tool.
 * Email addresses remain private and are not returned.
 */
export async function lookupUserForAdminFpAward(
  userId: string
): Promise<{ user: AdminFpRecipientLookup | null; error: string | null }> {
  const trimmed = userId.trim();
  if (!isValidAuthenticatedUserId(trimmed)) {
    return { user: null, error: 'Enter a valid authenticated user UUID.' };
  }

  try {
    const service = getSupabaseServiceClient();
    const [{ data: profile, error: profileError }, { data: wallet }] = await Promise.all([
      service
        .from('profiles')
        .select('id,username,display_name,role,status')
        .eq('id', trimmed)
        .maybeSingle(),
      service
        .from('fp_wallets' as any)
        .select('balance')
        .eq('user_id', trimmed)
        .maybeSingle<{ balance?: number }>(),
    ]);

    if (profileError) {
      return { user: null, error: `Failed to look up user: ${profileError.message}` };
    }
    if (!profile) {
      return { user: null, error: 'No user account found with that UUID.' };
    }

    const hasFpWallet = typeof wallet?.balance === 'number';
    return {
      user: {
        id: profile.id,
        username: profile.username,
        displayName: profile.display_name,
        role: profile.role as AppRole,
        status: profile.status,
        fpBalance: hasFpWallet ? Number(wallet.balance) : 700,
        hasFpWallet,
      },
      error: null,
    };
  } catch (err) {
    return { user: null, error: err instanceof Error ? err.message : 'Failed to look up user.' };
  }
}

/**
 * Server-side authorized admin FP reward execution returning the created ledger row.
 */
export async function executeAdminFpAward(input: {
  actorId: string;
  actorRole: AppRole;
  recipientId: string;
  amountFp: number;
  reason: string;
  idempotencyKey?: string;
}): Promise<{ ok: true; ledgerEntry: FpWalletLedgerRow } | { ok: false; error: string }> {
  const decision = authorizeFpReward({
    actorId: input.actorId,
    actorRole: input.actorRole,
    recipientId: input.recipientId,
    amountFp: input.amountFp,
    reason: input.reason,
  });

  if (!decision.allowed) {
    return { ok: false, error: decision.reason };
  }

  try {
    const service = getSupabaseServiceClient();
    const idempotencyKey =
      input.idempotencyKey?.trim() ||
      `admin_fp_award:${decision.record.administratorId}:${decision.record.recipientId}:${decision.record.timestamp}`;

    const { data, error } = await (service.rpc as any)('admin_award_fp', {
      p_administrator_id: decision.record.administratorId,
      p_recipient_id: decision.record.recipientId,
      p_amount: decision.record.amountFp,
      p_reason: decision.record.reason,
      p_idempotency_key: idempotencyKey,
      p_metadata: {
        administratorRole: decision.record.administratorRole,
        timestamp: decision.record.timestamp,
      },
    });

    if (error || !data) {
      return { ok: false, error: error?.message ?? 'Unable to record admin FP award.' };
    }

    await service.from('admin_audit_logs').insert({
      actor_id: decision.record.administratorId,
      actor_role: decision.record.administratorRole,
      action: 'fp.admin_award',
      target_type: 'profile',
      target_id: decision.record.recipientId,
      details: {
        administrator_id: decision.record.administratorId,
        recipient_id: decision.record.recipientId,
        amount_fp: decision.record.amountFp,
        reason: decision.record.reason,
        timestamp: decision.record.timestamp,
        ledger_entry_id: data.id ?? null,
        balance_after: data.balance_after ?? null,
      },
    });

    return { ok: true, ledgerEntry: mapLedgerRow(data) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unable to record admin FP award.' };
  }
}
