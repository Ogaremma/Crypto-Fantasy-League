import { notFound } from 'next/navigation';
import { isSupabaseConfigured } from '@/lib/config';
import { loadDraftSquadForCurrentUser } from '@backend/squad/data';
import { getMyCompetitionEntry, getPublicCompetitionById, listCompetitionEntries } from '@backend/competitions/data';
import { loadLeaderboard } from '@backend/leaderboard/data';
import CompetitionDetailClient from './CompetitionDetailClient';

export const dynamic = 'force-dynamic';

export default async function CompetitionDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [competitionRes, entriesRes, myEntryRes, squad, leaderboard] = await Promise.all([
    getPublicCompetitionById(id),
    listCompetitionEntries(id),
    getMyCompetitionEntry(id),
    isSupabaseConfigured() ? loadDraftSquadForCurrentUser() : Promise.resolve(null),
    loadLeaderboard(id),
  ]);

  if (competitionRes.configured && !competitionRes.competition && !competitionRes.error) notFound();

  return (
    <CompetitionDetailClient
      competition={competitionRes.competition}
      loadError={competitionRes.error ?? entriesRes.error ?? myEntryRes.error ?? null}
      entries={entriesRes.entries}
      myEntry={myEntryRes.entry}
      authenticated={myEntryRes.authenticated}
      hasReadySquad={!!squad?.draftSquad && !!squad.draftSquad.captainCoinId && squad.draftSquad.coins.length >= 1}
      squadError={squad?.error ?? (!isSupabaseConfigured() ? 'Supabase not configured; squad status unavailable.' : null)}
      draftSquad={squad?.draftSquad ?? null}
      coins={squad?.coins ?? []}
      leaderboard={leaderboard}
    />
  );
}
