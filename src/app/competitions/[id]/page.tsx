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
import { loadCustodialUsdcWalletForCurrentUser } from '@backend/custodial-usdc/service';
import { listActivePasskeysForUser } from '@backend/wallet/passkey';
import { isPaidUsdcEntryEnabled } from '@backend/escrow/competition-entry';
import { isParticipantTxEnabled } from '@backend/wallet/tx-authorization';
import CompetitionDetailClient from './CompetitionDetailClient';

export const dynamic = 'force-dynamic';

export default async function CompetitionDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = isSupabaseConfigured() ? await getCurrentUser() : null;
  const viewerUserId = user?.id ?? null;

  const [competitionRes, entriesRes, myEntryRes, squad, leaderboard, adminContributions, usdcWallet, passkeys] = await Promise.all([
    getPublicCompetitionById(id),
    listCompetitionEntries(id, viewerUserId),
    getMyCompetitionEntry(id),
    viewerUserId ? loadDraftSquadForCurrentUser({ syncTiers: false }) : Promise.resolve(null),
    loadLeaderboard(id, { strictCompetitionId: true }),
    listVerifiedAdminContributions(id),
    viewerUserId ? loadCustodialUsdcWalletForCurrentUser().catch(() => null) : Promise.resolve(null),
    viewerUserId ? listActivePasskeysForUser(viewerUserId).catch(() => []) : Promise.resolve([]),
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
      paidEntryEnabled={isPaidUsdcEntryEnabled()}
      participantTxEnabled={isParticipantTxEnabled()}
      availableUsdcBaseUnitsStr={usdcWallet?.schemaAvailable ? usdcWallet.availableBaseUnits.toString() : '0'}
      activePasskeyId={passkeys[0]?.id ?? null}
      walletAddress={usdcWallet?.depositAddress ?? null}
    />
  );
}
