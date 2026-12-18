'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { isSupabaseConfigured } from '@/lib/config';
import { getSupabaseServerClient } from '@backend/supabase/server';

export async function updateSquadPersistenceAction(formData: FormData): Promise<void> {
  if (!isSupabaseConfigured()) {
    redirect('/settings?message=Supabase+is+not+configured.&tone=error');
  }

  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect('/login?next=/settings');
  }

  const mode = String(formData.get('keepSquad') ?? 'true');
  const keepSquad = mode !== 'false';

  const { error } = await supabase
    .from('profiles')
    .update({ keep_squad_between_competitions: keepSquad } as never)
    .eq('id', user.id);

  if (error) {
    const msg = /keep_squad_between_competitions/i.test(error.message)
      ? 'Squad persistence preference requires the pending platform migration to be applied.'
      : `Unable to save preference: ${error.message}`;
    redirect(`/settings?message=${encodeURIComponent(msg)}&tone=error`);
  }

  revalidatePath('/settings');
  revalidatePath('/build-squad');
  revalidatePath('/dashboard');
  redirect(
    `/settings?message=${encodeURIComponent(
      keepSquad
        ? 'Preference saved: your draft squad will persist between competitions.'
        : 'Preference saved: your draft squad will reset after each competition entry.'
    )}&tone=success`
  );
}
