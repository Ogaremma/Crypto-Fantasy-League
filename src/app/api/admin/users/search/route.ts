import { NextResponse } from 'next/server';
import { getSupabaseServerClient, getSupabaseServiceClient } from '@backend/supabase/server';
import { createAdminSelectionToken } from '@backend/admin/selection-token';
import { isAdminRole } from '@shared/auth/roles';
import { isSupabaseConfigured } from '@/lib/config';

export const dynamic = 'force-dynamic';

/**
 * Browser-facing admin user search result.
 * Intentionally omits both email addresses and raw account UUIDs.
 * Uses an opaque, short-lived HMAC-signed `selectionToken` bound to the requesting admin.
 */
export interface AdminUserSearchResult {
  selectionToken: string;
  username: string | null;
  displayName: string | null;
  role: string;
  status: string;
  fpBalance: number;
  hasFpWallet: boolean;
  isSelf: boolean;
}

export async function GET(request: Request) {
  if (!isSupabaseConfigured() || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return NextResponse.json({ error: 'Admin user search is not configured.' }, { status: 503 });
  }

  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  }

  const { data: actorProfile } = await supabase
    .from('profiles')
    .select('role,status')
    .eq('id', user.id)
    .maybeSingle();

  if (!actorProfile || actorProfile.status !== 'active' || !isAdminRole(actorProfile.role)) {
    return NextResponse.json({ error: 'Administrator privileges required.' }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  const rawQuery = (searchParams.get('q') ?? '').trim();
  const sanitized = rawQuery.replace(/^@+/, '').replace(/[^a-zA-Z0-9 _-]/g, '').trim().slice(0, 40);

  if (sanitized.length < 2) {
    return NextResponse.json({ users: [] as AdminUserSearchResult[] }, { headers: { 'cache-control': 'no-store' } });
  }

  const service = getSupabaseServiceClient();
  const { data: profiles, error } = await service
    .from('profiles')
    .select('id,username,display_name,role,status')
    .or(`username.ilike.%${sanitized}%,display_name.ilike.%${sanitized}%`)
    .order('username', { ascending: true, nullsFirst: false })
    .limit(10);

  if (error) {
    return NextResponse.json({ error: 'Failed to search users.' }, { status: 500 });
  }

  const rows = profiles ?? [];
  const ids = rows.map((r) => r.id);
  const fpMap = new Map<string, number>();

  if (ids.length > 0) {
    const { data: wallets } = await service
      .from('fp_wallets' as any)
      .select('user_id,balance')
      .in('user_id', ids);
    for (const w of ((wallets ?? []) as unknown as Array<{ user_id: string; balance: number }>)) {
      fpMap.set(w.user_id, Number(w.balance));
    }
  }

  // Never expose email addresses or raw account UUIDs in browser-facing JSON.
  const users: AdminUserSearchResult[] = rows.map((p) => {
    const hasFpWallet = fpMap.has(p.id);
    return {
      selectionToken: createAdminSelectionToken({
        actorId: user.id,
        targetUserId: p.id,
        username: p.username,
      }),
      username: p.username,
      displayName: p.display_name,
      role: p.role,
      status: p.status,
      fpBalance: hasFpWallet ? fpMap.get(p.id)! : 700,
      hasFpWallet,
      isSelf: p.id === user.id,
    };
  });

  return NextResponse.json({ users }, { headers: { 'cache-control': 'no-store' } });
}
