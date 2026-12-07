import { notFound } from 'next/navigation';
import { isSupabaseConfigured } from '@/lib/config';
import { loadDraftSquadForCurrentUser } from '@backend/squad/data';
import { DEMO_COMPETITIONS } from '@/lib/demo-fixtures';
import CompetitionDetailClient from './CompetitionDetailClient';

export const dynamic = 'force-dynamic';

export default async function CompetitionDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const competition = DEMO_COMPETITIONS.find(c => c.id === id);
  if (!competition) notFound();
  const squad = isSupabaseConfigured() ? await loadDraftSquadForCurrentUser() : null;
  const hasReadySquad = !!squad?.draftSquad && squad.draftSquad.coins.length === 5 && !!squad.draftSquad.captainCoinId;
  return (
    <CompetitionDetailClient
      competition={competition}
      hasReadySquad={hasReadySquad}
      squadError={squad?.error ?? (!isSupabaseConfigured() ? 'Supabase not configured; squad status unavailable.' : null)}
      draftSquad={squad?.draftSquad ?? null}
      coins={squad?.coins ?? []}
    />
  );
}
