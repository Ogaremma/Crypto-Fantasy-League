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
  revalidatePath('/dashboard');

  if (data?.alreadyJoined) {
    return { status: 'success', message: 'You already have an entry for this competition. Your locked squad snapshot remains unchanged.' };
  }
  return {
    status: 'success',
    message: 'Squad snapshot locked and entry recorded. For free-entry competitions this entry is confirmed for gameplay; no USDC payment was collected/verified.',
  };
}
