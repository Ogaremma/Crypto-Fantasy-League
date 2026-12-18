'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { isSupabaseConfigured } from '@/lib/config';
import { getSupabaseServerClient } from '@backend/supabase/server';

export type JoinCompetitionState = { status: 'idle' | 'success' | 'error'; message?: string };

export async function joinCompetitionAction(
  _prev: JoinCompetitionState,
  formData: FormData
): Promise<JoinCompetitionState> {
  if (!isSupabaseConfigured()) return { status: 'error', message: 'Supabase is not configured.' };
  const competitionId = String(formData.get('competitionId') ?? '').trim();
  if (!competitionId) return { status: 'error', message: 'Missing competition reference.' };

  const supabase = await getSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent(`/competitions/${competitionId}`)}`);
  }

  const { data, error } = await (supabase.rpc as any)('join_competition', { p_competition_id: competitionId });
  if (error) {
    const msg = error.message || 'Unable to join competition.';
    if (msg.includes('Paid USDC entry is disabled')) {
      return { status: 'error', message: 'Paid USDC entry is not enabled yet. No payment was taken and no entry was confirmed.' };
    }
    if (msg.includes('registration window') || msg.includes('registration is not open')) {
      return { status: 'error', message: 'Registration is not open for this competition.' };
    }
    return { status: 'error', message: msg };
  }

  revalidatePath('/competitions');
  revalidatePath(`/competitions/${competitionId}`);
  revalidatePath('/entries');
  revalidatePath('/dashboard');

  if (data?.alreadyJoined) {
    return { status: 'success', message: 'You already have an entry for this competition. Your locked squad snapshot remains unchanged.' };
  }
  const resetNote = data?.draftReset
    ? ' Your draft squad was reset per your squad persistence preference.'
    : '';
  return {
    status: 'success',
    message: `Squad snapshot locked and entry confirmed for gameplay.${resetNote}`,
  };
}

export async function leaveCompetitionAction(
  _prev: JoinCompetitionState,
  formData: FormData
): Promise<JoinCompetitionState> {
  if (!isSupabaseConfigured()) return { status: 'error', message: 'Supabase is not configured.' };
  const competitionId = String(formData.get('competitionId') ?? '').trim();
  if (!competitionId) return { status: 'error', message: 'Missing competition reference.' };

  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    redirect(`/login?next=${encodeURIComponent(`/competitions/${competitionId}`)}`);
  }

  const { error } = await (supabase.rpc as any)('leave_competition', { p_competition_id: competitionId });
  if (error) {
    const msg = error.message || 'Unable to leave competition.';
    if (/Could not find the function|does not exist/i.test(msg)) {
      return {
        status: 'error',
        message: 'Leaving competitions before lock requires the pending platform migration to be applied.',
      };
    }
    return { status: 'error', message: msg };
  }

  revalidatePath('/competitions');
  revalidatePath(`/competitions/${competitionId}`);
  revalidatePath('/entries');
  revalidatePath('/dashboard');

  return {
    status: 'success',
    message: 'You withdrew from this competition before registration closed.',
  };
}
