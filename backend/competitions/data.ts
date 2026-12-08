import 'server-only';

import { getSupabaseServiceClient } from '@backend/supabase/server';
import { getSupabaseServerClient } from '@backend/supabase/server';
import { isSupabaseConfigured } from '@/lib/config';
import { redactBlindDraftEntries } from '@/lib/competitions/lifecycle';

export type CompetitionRow = {
  id: string;
  name: string;
  description: string | null;
  frequency: 'daily' | 'weekly';
  status: 'upcoming'|'registration_open'|'registration_closed'|'in_progress'|'completed'|'settled'|'cancelled'|'paused';
  entry_fee: string;
  max_participants: number;
  current_participants: number;
  registration_opens_at: string;
  registration_closes_at: string;
  competition_starts_at: string;
  competition_ends_at: string;
  prize_pool: string;
  platform_fee: string;
  is_published: boolean;
  published_at: string | null;
  is_finalized: boolean;
  is_settled: boolean;
  created_at: string;
};

export type CompetitionEntryRow = {
  id: string;
  user_id: string;
  squad_id: string | null;
  status: 'pending'|'confirmed'|'failed'|'refunded';
  created_at: string;
  username: string | null;
  squad_name: string | null;
  selectionHidden?: boolean;
};

export type CompetitionListResult = { configured: boolean; competitions: CompetitionRow[]; error: string | null };

export async function listPublicCompetitions(): Promise<CompetitionListResult> {
  if (!isSupabaseConfigured()) return { configured: false, competitions: [], error: 'Supabase is not configured.' };
  try {
    const supabase = getSupabaseServiceClient();
    const { data, error } = await supabase
      .from('competitions')
      .select('id,name,description,frequency,status,entry_fee,max_participants,current_participants,registration_opens_at,registration_closes_at,competition_starts_at,competition_ends_at,prize_pool,platform_fee,is_published,published_at,is_finalized,is_settled,created_at')
      .eq('is_published', true)
      .not('status', 'in', '("cancelled","paused")')
      .order('competition_starts_at', { ascending: true })
      .limit(100);
    if (error) return { configured: true, competitions: [], error: `Failed to load competitions: ${error.message}` };
    return { configured: true, competitions: (data ?? []) as CompetitionRow[], error: null };
  } catch (err) {
    return { configured: true, competitions: [], error: err instanceof Error ? err.message : 'Failed to load competitions.' };
  }
}

export async function getPublicCompetitionById(id: string): Promise<{ configured: boolean; competition: CompetitionRow | null; error: string | null }> {
  if (!isSupabaseConfigured()) return { configured: false, competition: null, error: 'Supabase is not configured.' };
  try {
    const supabase = getSupabaseServiceClient();
    const { data, error } = await supabase
      .from('competitions')
      .select('id,name,description,frequency,status,entry_fee,max_participants,current_participants,registration_opens_at,registration_closes_at,competition_starts_at,competition_ends_at,prize_pool,platform_fee,is_published,published_at,is_finalized,is_settled,created_at')
      .eq('id', id)
      .eq('is_published', true)
      .not('status', 'in', '("cancelled","paused")')
      .maybeSingle();
    if (error) return { configured: true, competition: null, error: `Failed to load competition: ${error.message}` };
    return { configured: true, competition: (data as CompetitionRow | null) ?? null, error: null };
  } catch (err) {
    return { configured: true, competition: null, error: err instanceof Error ? err.message : 'Failed to load competition.' };
  }
}

export async function listCompetitionEntries(
  competitionId: string,
  viewerUserId: string | null = null
): Promise<{ entries: CompetitionEntryRow[]; error: string | null }> {
  if (!isSupabaseConfigured()) return { entries: [], error: 'Supabase is not configured.' };
  try {
    const supabase = getSupabaseServiceClient();
    const [{ data: comp }, { data, error }] = await Promise.all([
      supabase
        .from('competitions')
        .select('status,competition_starts_at')
        .eq('id', competitionId)
        .maybeSingle(),
      supabase
        .from('entries')
        .select('id,user_id,squad_id,status,created_at,profiles!entries_user_id_fkey(username),squads!entries_squad_id_fkey(name)')
        .eq('competition_id', competitionId)
        .in('status', ['pending', 'confirmed'])
        .order('created_at', { ascending: true })
        .limit(500),
    ]);
    if (error) return { entries: [], error: `Failed to load entries: ${error.message}` };
    const rows = (data ?? []) as any[];
    const mapped: CompetitionEntryRow[] = rows.map((r) => ({
      id: r.id,
      user_id: r.user_id,
      squad_id: r.squad_id,
      status: r.status,
      created_at: r.created_at,
      username: Array.isArray(r.profiles) ? r.profiles[0]?.username ?? null : r.profiles?.username ?? null,
      squad_name: Array.isArray(r.squads) ? r.squads[0]?.name ?? null : r.squads?.name ?? null,
    }));

    const redacted = redactBlindDraftEntries(mapped, {
      competitionStatus: comp?.status ?? 'upcoming',
      competitionStartsAt: comp?.competition_starts_at ?? null,
      viewerUserId,
    });

    return {
      entries: redacted,
      error: null,
    };
  } catch (err) {
    return { entries: [], error: err instanceof Error ? err.message : 'Failed to load entries.' };
  }
}

export async function getMyCompetitionEntry(competitionId: string): Promise<{ entry: any | null; error: string | null; authenticated: boolean }> {
  if (!isSupabaseConfigured()) return { entry: null, error: null, authenticated: false };
  try {
    const supabase = await getSupabaseServerClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return { entry: null, error: null, authenticated: false };
    const { data, error } = await (supabase.rpc as any)('get_my_competition_entry', { p_competition_id: competitionId });
    if (error) return { entry: null, error: `Failed to load your entry: ${error.message}`, authenticated: true };
    return { entry: data ?? null, error: null, authenticated: true };
  } catch (err) {
    return { entry: null, error: err instanceof Error ? err.message : 'Failed to load your entry.', authenticated: false };
  }
}
