import { isSupabaseConfigured } from '@/lib/config';
import { loadDraftSquadForCurrentUser } from '@backend/squad/data';
import { DEMO_COMPETITIONS } from '@/lib/demo-fixtures';
import CompetitionsListClient from './CompetitionsListClient';

export const dynamic = 'force-dynamic';

export default async function CompetitionsPage() {
  const squad = isSupabaseConfigured() ? await loadDraftSquadForCurrentUser() : null;
  const hasReadySquad = !!squad?.draftSquad && squad.draftSquad.coins.length === 5 && !!squad.draftSquad.captainCoinId;
  return <CompetitionsListClient competitions={DEMO_COMPETITIONS} hasReadySquad={hasReadySquad} squadError={squad?.error ?? (!isSupabaseConfigured() ? 'Supabase not configured; squad status unavailable.' : null)} />;
}
