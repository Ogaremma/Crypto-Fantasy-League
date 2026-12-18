import { getSupabaseServiceClient } from '@backend/supabase/server';
import type { Database } from '@/types/database';

export type AdminCompetition = Database['public']['Tables']['competitions']['Row'];
export type AdminProfileRow = Database['public']['Tables']['profiles']['Row'];
export type AdminAuditLog = Database['public']['Tables']['admin_audit_logs']['Row'];
export type AdminWalletRow = Database['public']['Tables']['wallet_accounts']['Row'];

const SERVICE_ERROR =
  'Admin data requires SUPABASE_SERVICE_ROLE_KEY. Add it to the server environment; never expose it with a NEXT_PUBLIC_ prefix.';

export function isAdminDataConfigured(): boolean {
  return Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);
}

function getClientOrError() {
  if (!isAdminDataConfigured()) {
    return { client: null, error: SERVICE_ERROR } as const;
  }

  try {
    return { client: getSupabaseServiceClient(), error: null } as const;
  } catch {
    return { client: null, error: 'Unable to initialise the admin data client.' } as const;
  }
}

export async function getAdminCompetitions(): Promise<{
  competitions: AdminCompetition[];
  error: string | null;
}> {
  const { client, error } = getClientOrError();
  if (!client) return { competitions: [], error };

  const { data, error: queryError } = await client
    .from('competitions')
    .select('*')
    .order('competition_starts_at', { ascending: false })
    .limit(100);

  if (queryError) {
    return { competitions: [], error: 'Unable to load competitions.' };
  }

  return { competitions: data ?? [], error: null };
}

export interface AdminParticipantOption {
  userId: string;
  rank: number;
  totalScore: number;
  displayName: string;
  walletAddress: string | null;
  approved: boolean;
}

/**
 * Loads finalized ranked participants (with wallet + approval state) for admin-selected winner approval.
 * Best-effort: returns an empty map when the pending winner-approval migration is not yet applied.
 */
export async function getAdminCompetitionParticipantOptions(
  competitionIds: string[]
): Promise<Map<string, AdminParticipantOption[]>> {
  const result = new Map<string, AdminParticipantOption[]>();
  if (competitionIds.length === 0) return result;
  const { client } = getClientOrError();
  if (!client) return result;

  try {
    const { data: scoreRows, error: scoreErr } = await (client.from('competition_scores' as any) as any)
      .select('competition_id, user_id, rank, total_score')
      .in('competition_id', competitionIds)
      .order('rank', { ascending: true });
    if (scoreErr) return result;

    const scores = (scoreRows ?? []) as Array<{
      competition_id: string;
      user_id: string;
      rank: number;
      total_score: number;
    }>;
    const userIds = Array.from(new Set(scores.map((s) => s.user_id)));

    const { data: profileRows } = await client
      .from('profiles')
      .select('id, username, display_name')
      .in('id', userIds);
    const nameById = new Map<string, string>();
    for (const p of (profileRows ?? []) as Array<{
      id: string;
      username: string | null;
      display_name: string | null;
    }>) {
      nameById.set(p.id, p.display_name || p.username || p.id.slice(0, 8));
    }

    const { data: walletRows } = await client
      .from('wallet_accounts')
      .select('user_id, address, status')
      .in('user_id', userIds);
    const walletById = new Map<string, string | null>();
    for (const w of (walletRows ?? []) as Array<{
      user_id: string;
      address: string | null;
      status: string;
    }>) {
      if (w.status === 'ready') walletById.set(w.user_id, w.address);
    }

    const approvedKeys = new Set<string>();
    const { data: approvalRows } = await (client.from('competition_winner_approvals' as any) as any)
      .select('competition_id, user_id')
      .in('competition_id', competitionIds)
      .eq('status', 'approved');
    for (const a of (approvalRows ?? []) as Array<{ competition_id: string; user_id: string }>) {
      approvedKeys.add(`${a.competition_id}:${a.user_id}`);
    }

    for (const s of scores) {
      const list = result.get(s.competition_id) ?? [];
      list.push({
        userId: s.user_id,
        rank: s.rank,
        totalScore: Number(s.total_score),
        displayName: nameById.get(s.user_id) ?? s.user_id.slice(0, 8),
        walletAddress: walletById.get(s.user_id) ?? null,
        approved: approvedKeys.has(`${s.competition_id}:${s.user_id}`),
      });
      result.set(s.competition_id, list);
    }
  } catch {
    return result;
  }
  return result;
}

export async function getAdminUsers({
  page = 1,
  pageSize = 20,
  search = '',
}: {
  page?: number;
  pageSize?: number;
  search?: string;
}): Promise<{
  users: AdminProfileRow[];
  total: number;
  page: number;
  pageSize: number;
  error: string | null;
}> {
  const safePage = Math.max(1, page);
  const safePageSize = Math.min(100, Math.max(5, pageSize));
  const { client, error } = getClientOrError();

  if (!client) {
    return { users: [], total: 0, page: safePage, pageSize: safePageSize, error };
  }

  const from = (safePage - 1) * safePageSize;
  const to = from + safePageSize - 1;
  const term = search.replace(/[^a-zA-Z0-9 _-]/g, '').trim().slice(0, 40);

  let query = client
    .from('profiles')
    .select('*', { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(from, to);

  if (term) {
    query = query.or(`username.ilike.%${term}%,display_name.ilike.%${term}%`);
  }

  const { data, error: queryError, count } = await query;

  if (queryError) {
    return {
      users: [],
      total: 0,
      page: safePage,
      pageSize: safePageSize,
      error: 'Unable to load users.',
    };
  }

  return {
    users: data ?? [],
    total: count ?? 0,
    page: safePage,
    pageSize: safePageSize,
    error: null,
  };
}

export async function getAdminAuditLogs(): Promise<{
  logs: AdminAuditLog[];
  error: string | null;
}> {
  const { client, error } = getClientOrError();
  if (!client) return { logs: [], error };

  const { data, error: queryError } = await client
    .from('admin_audit_logs')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);

  if (queryError) {
    return { logs: [], error: 'Unable to load audit logs.' };
  }

  return { logs: data ?? [], error: null };
}

export async function getRoleChangeAuditLogs(): Promise<{
  logs: AdminAuditLog[];
  error: string | null;
}> {
  const { client, error } = getClientOrError();
  if (!client) return { logs: [], error };

  const { data, error: queryError } = await client
    .from('admin_audit_logs')
    .select('*')
    .in('action', ['user.role_update', 'admin_bootstrap_role_assigned'])
    .order('created_at', { ascending: false })
    .limit(25);

  if (queryError) {
    return { logs: [], error: 'Unable to load role-change audit history.' };
  }

  return { logs: data ?? [], error: null };
}

export async function getAdminWallets(): Promise<{
  wallets: AdminWalletRow[];
  error: string | null;
}> {
  const { client, error } = getClientOrError();
  if (!client) return { wallets: [], error };

  const { data, error: queryError } = await client
    .from('wallet_accounts')
    .select('*')
    .order('updated_at', { ascending: false })
    .limit(100);

  if (queryError) {
    return { wallets: [], error: 'Unable to load wallet records.' };
  }

  return { wallets: data ?? [], error: null };
}

export async function getAdminCompetitionCounts(): Promise<{
  upcoming: number;
  live: number;
  completed: number;
  paused: number;
} | null> {
  const { client } = getClientOrError();
  if (!client) return null;

  const [upcoming, live, completed, paused] = await Promise.all([
    client
      .from('competitions')
      .select('id', { count: 'exact', head: true })
      .in('status', ['upcoming', 'registration_open', 'registration_closed']),
    client
      .from('competitions')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'in_progress'),
    client
      .from('competitions')
      .select('id', { count: 'exact', head: true })
      .in('status', ['completed', 'settled']),
    client
      .from('competitions')
      .select('id', { count: 'exact', head: true })
      .eq('status', 'paused'),
  ]);

  return {
    upcoming: upcoming.count ?? 0,
    live: live.count ?? 0,
    completed: completed.count ?? 0,
    paused: paused.count ?? 0,
  };
}
