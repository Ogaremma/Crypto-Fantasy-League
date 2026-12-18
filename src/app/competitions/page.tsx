import { isSupabaseConfigured } from '@/lib/config';
import { getCurrentUser } from '@backend/auth/guards';
import { isFiveTierDraftReady, loadDraftSquadForCurrentUser } from '@backend/squad/data';
import { listPublicCompetitions } from '@backend/competitions/data';
import CompetitionsListClient from './CompetitionsListClient';

export const dynamic = 'force-dynamic';

export default async function CompetitionsPage() {
  const user = isSupabaseConfigured() ? await getCurrentUser() : null;
  const authenticated = Boolean(user);

  const [squad, comps] = await Promise.all([
    authenticated ? loadDraftSquadForCurrentUser({ syncTiers: false }) : Promise.resolve(null),
    listPublicCompetitions(),
  ]);

  const hasReadySquad = squad ? isFiveTierDraftReady(squad.draftSquad, squad.coins) : false;

  return (
    <CompetitionsListClient
      competitions={comps.competitions}
      configured={comps.configured}
      loadError={comps.error}
      authenticated={authenticated}
      hasReadySquad={hasReadySquad}
      squadError={squad?.error ?? (!isSupabaseConfigured() ? 'Supabase not configured; team status unavailable.' : null)}
    />
  );
}
