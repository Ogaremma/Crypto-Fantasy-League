import { notFound } from 'next/navigation';
import { isSupabaseConfigured } from '@/lib/config';
import { getCurrentUser } from '@backend/auth/guards';
import { isFiveTierDraftReady, loadDraftSquadForCurrentUser } from '@backend/squad/data';
import {
  getMyCompetitionEntry,
  getPublicCompetitionById,
  listCompetitionEntries,
  listVerifiedAdminContributions,
} from '@backend/competitions/data';
import { loadLeaderboard } from '@backend/leaderboard/data';
import CompetitionDetailClient from './CompetitionDetailClient';

export const dynamic = 'force-dynamic';

export default async function CompetitionDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = isSupabaseConfigured() ? await getCurrentUser() : null;
  const viewerUserId = user?.id ?? null;

  const [competitionRes, entriesRes, myEntryRes, squad, leaderboard, adminContributions] = await Promise.all([
    getPublicCompetitionById(id),
    listCompetitionEntries(id, viewerUserId),
    getMyCompetitionEntry(id),
    viewerUserId ? loadDraftSquadForCurrentUser({ syncTiers: false }) : Promise.resolve(null),
    loadLeaderboard(id, { strictCompetitionId: true }),
    listVerifiedAdminContributions(id),
  ]);

  if (competitionRes.configured && !competitionRes.competition && !competitionRes.error) notFound();

  const hasReadySquad = squad ? isFiveTierDraftReady(squad.draftSquad, squad.coins) : false;

  return (
    <CompetitionDetailClient
      competition={competitionRes.competition}
      loadError={competitionRes.error ?? entriesRes.error ?? myEntryRes.error ?? null}
      entries={entriesRes.entries}
      myEntry={myEntryRes.entry}
      authenticated={myEntryRes.authenticated}
      hasReadySquad={hasReadySquad}
      squadError={squad?.error ?? (!isSupabaseConfigured() ? 'Supabase not configured; team status unavailable.' : null)}
      draftSquad={squad?.draftSquad ?? null}
      coins={squad?.coins ?? []}
      leaderboard={leaderboard}
      adminContributions={adminContributions}
    />
  );
}
