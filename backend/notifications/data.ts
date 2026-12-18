import 'server-only';

import { getSupabaseServerClient } from '@backend/supabase/server';
import { getCurrentUser } from '@backend/auth/guards';
import { isSupabaseConfigured } from '@/lib/config';

export interface UserNotification {
  id: string;
  category: 'competition' | 'squad' | 'wallet' | 'system' | 'admin';
  title: string;
  body: string;
  actionUrl: string | null;
  readAt: string | null;
  createdAt: string;
}

export async function loadNotificationsForCurrentUser(limit = 15): Promise<{
  notifications: UserNotification[];
  unreadCount: number;
  available: boolean;
}> {
  if (!isSupabaseConfigured()) {
    return { notifications: [], unreadCount: 0, available: false };
  }
  try {
    const user = await getCurrentUser();
    if (!user) return { notifications: [], unreadCount: 0, available: false };
    const supabase = await getSupabaseServerClient();

    const { data, error } = await (supabase.from('notifications' as any) as any)
      .select('id,category,title,body,action_url,read_at,created_at')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) {
      // Gracefully degrade when pending migration 20261210000004 is not yet applied
      return { notifications: [], unreadCount: 0, available: false };
    }

    const notifications: UserNotification[] = ((data ?? []) as any[]).map((r) => ({
      id: String(r.id),
      category: r.category ?? 'system',
      title: String(r.title ?? ''),
      body: String(r.body ?? ''),
      actionUrl: typeof r.action_url === 'string' ? r.action_url : null,
      readAt: typeof r.read_at === 'string' ? r.read_at : null,
      createdAt: String(r.created_at ?? new Date().toISOString()),
    }));

    const unreadCount = notifications.filter((n) => !n.readAt).length;
    return { notifications, unreadCount, available: true };
  } catch {
    return { notifications: [], unreadCount: 0, available: false };
  }
}
