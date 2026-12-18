'use server';

import { revalidatePath } from 'next/cache';
import { isSupabaseConfigured } from '@/lib/config';
import { getSupabaseServerClient } from '@backend/supabase/server';

export async function markNotificationReadAction(formData: FormData): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const notificationId = String(formData.get('notificationId') ?? '').trim();
  if (!notificationId) return;

  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;

  await (supabase.from('notifications' as any) as any)
    .update({ read_at: new Date().toISOString() })
    .eq('id', notificationId)
    .eq('user_id', user.id);

  revalidatePath('/dashboard');
  revalidatePath('/settings');
}

export async function markAllNotificationsReadAction(): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;

  await (supabase.from('notifications' as any) as any)
    .update({ read_at: new Date().toISOString() })
    .eq('user_id', user.id)
    .is('read_at', null);

  revalidatePath('/dashboard');
  revalidatePath('/settings');
}
