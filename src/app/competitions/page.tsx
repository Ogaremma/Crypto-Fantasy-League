import { isSupabaseConfigured } from '@/lib/config';
import { loadDraftSquadForCurrentUser } from '@backend/squad/data';
import { listPublicCompetitions } from '@backend/competitions/data';
import CompetitionsListClient from './CompetitionsListClient';

export const dynamic = 'force-dynamic';

export default async function CompetitionsPage() {
  const squad = isSupabaseConfigured() ? await loadDraftSquadForCurrentUser() : null;
  const comps = await listPublicCompetitions();
  return (
    <CompetitionsListClient
      competitions={comps.competitions}
      configured={comps.configured}
      loadError={comps.error}
      hasReadySquad={!!squad?.draftSquad && !!squad.draftSquad.captainCoinId && squad.draftSquad.coins.length >= 1}
      squadError={squad?.error ?? (!isSupabaseConfigured() ? 'Supabase not configured; squad status unavailable.' : null)}
    />
  );
}
