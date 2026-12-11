import { redirect } from 'next/navigation';
import { getSupabaseServerClient } from '@backend/supabase/server';
import { isSupabaseConfigured } from '@/lib/config';
import { loadDraftSquadForCurrentUser } from '@backend/squad/data';
import BuildSquadClient from './BuildSquadClient';

export const dynamic = 'force-dynamic';

export default async function BuildSquadPage() {
  if (!isSupabaseConfigured()) {
    return (
      <BuildSquadClient
        initialConfigured={false}
        initialMode="unavailable"
        initialCoins={[]}
        initialDraftSquad={null}
        initialError="Supabase is not configured. Real squad persistence is unavailable in this environment."
      />
    );
  }

  const supabase = await getSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    redirect('/login?next=/build-squad');
  }

  const result = await loadDraftSquadForCurrentUser();
  return (
    <BuildSquadClient
      initialConfigured={result.configured}
      initialMode={result.mode}
      initialCoins={result.coins}
      initialDraftSquad={result.draftSquad}
      initialAvailableFp={result.availableFp}
      initialError={result.error}
      initialWarning={result.tierSyncWarning ?? null}
    />
  );
}
