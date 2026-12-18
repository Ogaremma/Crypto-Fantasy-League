import 'server-only';

import { getSupabaseServiceClient, getSupabaseServerClient } from '@backend/supabase/server';
import { getCurrentUser } from '@backend/auth/guards';
import { isSupabaseConfigured } from '@/lib/config';
import { redactBlindDraftEntries } from '@/lib/competitions/lifecycle';
import {
  filterPublicCompetitions,
  isTestCompetition,
} from '@shared/competitions/public-visibility';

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
  admin_prize_pool?: string | number | null;
  escrow_competition_id?: string | number | null;
  min_entry_stake?: string | number | null;
  max_entry_stake?: string | number | null;
  squad_persistence?: 'persist' | 'reset' | null;
  is_published: boolean;
  published_at: string | null;
  is_finalized: boolean;
  is_settled: boolean;
  is_test?: boolean;
  created_at: string;
};

export type VerifiedAdminContributionRow = {
  id: string;
  competition_id: string;
  escrow_competition_id: string | number | null;
  admin_wallet_address: string;
  contract_address: string;
  chain_id: number;
  tx_hash: string;
  block_number: number;
  confirmations: number;
  amount_base_units: string;
  verification_status: 'verified_onchain' | 'refunded_onchain';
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

async function getPublicReadClient() {
  if (process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return getSupabaseServiceClient();
  }
  return getSupabaseServerClient();
}

export async function listPublicCompetitions(): Promise<CompetitionListResult> {
  if (!isSupabaseConfigured()) return { configured: false, competitions: [], error: 'Supabase is not configured.' };
  try {
    const supabase = await getPublicReadClient();
    const { data, error } = await supabase
      .from('competitions')
      .select('*')
      .eq('is_published', true)
      .not('status', 'in', '("cancelled","paused")')
      .order('competition_starts_at', { ascending: true })
      .limit(100);
    if (error) return { configured: true, competitions: [], error: `Failed to load competitions: ${error.message}` };
    return {
      configured: true,
      competitions: filterPublicCompetitions((data ?? []) as unknown as CompetitionRow[]),
      error: null,
    };
  } catch (err) {
    return { configured: true, competitions: [], error: err instanceof Error ? err.message : 'Failed to load competitions.' };
  }
}

export async function getPublicCompetitionById(id: string): Promise<{ configured: boolean; competition: CompetitionRow | null; error: string | null }> {
  if (!isSupabaseConfigured()) return { configured: false, competition: null, error: 'Supabase is not configured.' };
  try {
    const supabase = await getPublicReadClient();
    const { data, error } = await supabase
      .from('competitions')
      .select('*')
      .eq('id', id)
      .eq('is_published', true)
      .not('status', 'in', '("cancelled","paused")')
      .maybeSingle();
    if (error) return { configured: true, competition: null, error: `Failed to load competition: ${error.message}` };
    const competition = (data as CompetitionRow | null) ?? null;
    return {
      configured: true,
      competition: competition && !isTestCompetition(competition) ? competition : null,
      error: null,
    };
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
    const supabase = await getPublicReadClient();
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
    const user = await getCurrentUser();
    if (!user) return { entry: null, error: null, authenticated: false };
    const supabase = await getSupabaseServerClient();
    const { data, error } = await (supabase.rpc as any)('get_my_competition_entry', { p_competition_id: competitionId });
    if (error) return { entry: null, error: `Failed to load your entry: ${error.message}`, authenticated: true };
    return { entry: data ?? null, error: null, authenticated: true };
  } catch (err) {
    return { entry: null, error: err instanceof Error ? err.message : 'Failed to load your entry.', authenticated: false };
  }
}

export async function listVerifiedAdminContributions(
  competitionId: string
): Promise<VerifiedAdminContributionRow[]> {
  if (!isSupabaseConfigured()) return [];
  try {
    const supabase = await getPublicReadClient();
    const { data, error } = await (supabase.from('competition_admin_contributions' as any) as any)
      .select(
        'id,competition_id,escrow_competition_id,admin_wallet_address,contract_address,chain_id,tx_hash,block_number,confirmations,amount_base_units,verification_status,created_at'
      )
      .eq('competition_id', competitionId)
      .order('created_at', { ascending: false })
      .limit(25);
    if (error) return [];
    return (data ?? []) as VerifiedAdminContributionRow[];
  } catch {
    return [];
  }
}
