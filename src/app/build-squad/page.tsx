import { getCurrentUser } from '@backend/auth/guards';
import { isSupabaseConfigured } from '@/lib/config';
import { loadDraftSquadForCurrentUser, loadGuestTierBoardCoins } from '@backend/squad/data';
import { TEAM_BUDGET } from '@/lib/tiers';
import BuildSquadClient from './BuildSquadClient';

export const dynamic = 'force-dynamic';

export default async function BuildSquadPage({
  searchParams,
}: {
  searchParams?: Promise<{ restoreGuestDraft?: string; competitionId?: string }>;
}) {
  const resolvedSearch = (await searchParams) ?? {};
  const restoreGuestDraft = resolvedSearch.restoreGuestDraft === '1';
  const targetCompetitionId =
    typeof resolvedSearch.competitionId === 'string' && resolvedSearch.competitionId.trim()
      ? resolvedSearch.competitionId.trim()
      : null;

  if (!isSupabaseConfigured()) {
    const guestBoard = await loadGuestTierBoardCoins();
    return (
      <BuildSquadClient
        authenticated={false}
        initialConfigured={false}
        initialMode="unavailable"
        initialCoins={guestBoard.coins}
        initialDraftSquad={null}
        initialAvailableFp={TEAM_BUDGET}
        initialError="Supabase is not configured. Real team persistence is unavailable in this environment."
        initialWarning={guestBoard.warning}
        targetCompetitionId={targetCompetitionId}
        restoreGuestDraft={restoreGuestDraft}
      />
    );
  }

  const user = await getCurrentUser();

  if (!user) {
    const guestBoard = await loadGuestTierBoardCoins();
    return (
      <BuildSquadClient
        authenticated={false}
        initialConfigured
        initialMode="production"
        initialCoins={guestBoard.coins}
        initialDraftSquad={null}
        initialAvailableFp={TEAM_BUDGET}
        initialError={guestBoard.error}
        initialWarning={guestBoard.warning}
        targetCompetitionId={targetCompetitionId}
        restoreGuestDraft={restoreGuestDraft}
      />
    );
  }

  const result = await loadDraftSquadForCurrentUser({ syncTiers: true });
  return (
    <BuildSquadClient
      authenticated
      initialConfigured={result.configured}
      initialMode={result.mode}
      initialCoins={result.coins}
      initialDraftSquad={result.draftSquad}
      initialAvailableFp={result.availableFp}
      initialError={result.error}
      initialWarning={result.tierSyncWarning ?? null}
      schemaMissing={result.schemaMissing === true}
      targetCompetitionId={targetCompetitionId}
      restoreGuestDraft={restoreGuestDraft}
    />
  );
}
