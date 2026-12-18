import 'server-only';

import { getSupabaseServerClient } from '@backend/supabase/server';
import { getCurrentUser } from '@backend/auth/guards';
import { isSupabaseConfigured } from '@/lib/config';

export type PointsWalletSnapshot = {
  configured: boolean;
  userId: string | null;
  balance: number;
  earned: number;
  lost: number;
  entries: Array<{
    id: string;
    delta: number;
    balanceAfter: number;
    reason: string;
    competitionId: string | null;
    competitionScoreId: string | null;
    idempotencyKey: string;
    createdAt: string;
    metadata: Record<string, unknown>;
  }>;
  error: string | null;
};

function n(v: unknown): number {
  const num = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(num) ? num : 0;
}

export async function loadPointsWalletForCurrentUser(): Promise<PointsWalletSnapshot> {
  if (!isSupabaseConfigured()) {
    return { configured: false, userId: null, balance: 0, earned: 0, lost: 0, entries: [], error: 'Supabase is not configured.' };
  }
  const user = await getCurrentUser();
  if (!user) {
    return { configured: true, userId: null, balance: 0, earned: 0, lost: 0, entries: [], error: 'Authentication required.' };
  }
  const supabase = await getSupabaseServerClient();

  const [{ data: wallet, error: walletErr }, { data: ledger, error: ledgerErr }] = await Promise.all([
    supabase.from('points_wallets' as any).select('balance,updated_at').eq('user_id', user.id).maybeSingle(),
    supabase.from('points_ledger' as any).select('id,delta,balance_after,reason,competition_id,competition_score_id,idempotency_key,metadata,created_at').eq('user_id', user.id).order('created_at', { ascending: false }).limit(100),
  ]);

  if (walletErr) return { configured: true, userId: user.id, balance: 0, earned: 0, lost: 0, entries: [], error: `Failed to load points wallet: ${walletErr.message}` };
  if (ledgerErr) return { configured: true, userId: user.id, balance: n(wallet?.balance), earned: 0, lost: 0, entries: [], error: `Failed to load points ledger: ${ledgerErr.message}` };

  const entries = ((ledger ?? []) as any[]).map((row: any) => ({
    id: row.id,
    delta: n(row.delta),
    balanceAfter: n(row.balance_after),
    reason: row.reason,
    competitionId: row.competition_id ?? null,
    competitionScoreId: row.competition_score_id ?? null,
    idempotencyKey: row.idempotency_key,
    createdAt: row.created_at,
    metadata: (row.metadata ?? {}) as Record<string, unknown>,
  }));

  const earned = entries.filter((e: {delta:number}) => e.delta > 0).reduce((sum: number, e: {delta:number}) => sum + e.delta, 0);
  const lost = entries.filter((e: {delta:number}) => e.delta < 0).reduce((sum: number, e: {delta:number}) => sum + e.delta, 0);

  return {
    configured: true,
    userId: user.id,
    balance: n(wallet?.balance),
    earned,
    lost,
    entries,
    error: null,
  };
}
