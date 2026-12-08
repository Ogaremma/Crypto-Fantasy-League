import 'server-only';

import { getSupabaseServerClient } from '@backend/supabase/server';
import { isSupabaseConfigured } from '@/lib/config';
import { loadDraftSquadForCurrentUser, type DraftSquadLoadResult } from '@backend/squad/data';
import { loadPointsWalletForCurrentUser, type PointsWalletSnapshot } from '@backend/wallet/data';
import {
  computeDashboardMetrics,
  type DashboardCompetitionInput,
  type DashboardEntryInput,
  type DashboardMetrics,
  type DashboardWalletInput,
} from '@/lib/dashboard-stats';

export interface DashboardDataResult {
  configured: boolean;
  userId: string | null;
  userEmail: string | null;
  squad: DraftSquadLoadResult;
  pointsWallet: PointsWalletSnapshot;
  metrics: DashboardMetrics | null;
  dataErrors: string[];
}

export async function loadDashboardDataForCurrentUser(): Promise<DashboardDataResult> {
  if (!isSupabaseConfigured()) {
    return {
      configured: false,
      userId: null,
      userEmail: null,
      squad: {
        configured: false,
        mode: 'unavailable',
        coins: [],
        draftSquad: null,
        availableFp: 700,
        error: 'Supabase is not configured.',
      },
      pointsWallet: {
        configured: false,
        userId: null,
        balance: 0,
        earned: 0,
        lost: 0,
        entries: [],
        error: 'Supabase is not configured.',
      },
      metrics: null,
      dataErrors: ['Supabase is not configured.'],
    };
  }

  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if (authError || !user) {
    return {
      configured: true,
      userId: null,
      userEmail: null,
      squad: {
        configured: true,
        mode: 'unavailable',
        coins: [],
        draftSquad: null,
        availableFp: 700,
        error: 'Authentication required.',
      },
      pointsWallet: {
        configured: true,
        userId: null,
        balance: 0,
        earned: 0,
        lost: 0,
        entries: [],
        error: 'Authentication required.',
      },
      metrics: null,
      dataErrors: ['Authentication required.'],
    };
  }

  // Batch all user-scoped and public competition queries in parallel (no N+1 queries).
  const [squad, pointsWallet, walletRes, entriesRes, competitionsRes] = await Promise.all([
    loadDraftSquadForCurrentUser(),
    loadPointsWalletForCurrentUser(),
    supabase
      .from('wallet_accounts')
      .select('user_id,address,status')
      .eq('user_id', user.id)
      .maybeSingle(),
    supabase
      .from('entries')
      .select('id,user_id,competition_id,status,final_rank,competitions!entries_competition_id_fkey(status)')
      .eq('user_id', user.id),
    supabase
      .from('competitions')
      .select(
        'id,name,frequency,status,entry_fee,max_participants,current_participants,registration_opens_at,registration_closes_at,competition_starts_at,competition_ends_at,is_published'
      )
      .eq('is_published', true)
      .not('status', 'in', '("cancelled","paused")')
      .order('competition_starts_at', { ascending: true })
      .limit(50),
  ]);

  const dataErrors: string[] = [];
  if (walletRes.error) dataErrors.push(`Wallet lookup: ${walletRes.error.message}`);
  if (entriesRes.error) dataErrors.push(`Entries lookup: ${entriesRes.error.message}`);
  if (competitionsRes.error) dataErrors.push(`Competitions lookup: ${competitionsRes.error.message}`);

  const wallet: DashboardWalletInput | null = walletRes.data
    ? {
        userId: walletRes.data.user_id,
        address: walletRes.data.address,
        status: walletRes.data.status,
        // Live on-chain USDC balance sync is not yet enabled; never fabricate a balance.
        verifiedOnChainUsdcBaseUnits: null,
      }
    : null;

  const entries: DashboardEntryInput[] = ((entriesRes.data ?? []) as any[]).map((row) => {
    const comp = Array.isArray(row.competitions) ? row.competitions[0] : row.competitions;
    return {
      id: row.id,
      userId: row.user_id,
      competitionId: row.competition_id,
      status: row.status,
      finalRank: typeof row.final_rank === 'number' ? row.final_rank : null,
      competitionStatus: comp?.status ?? 'upcoming',
    };
  });

  const competitions: DashboardCompetitionInput[] = ((competitionsRes.data ?? []) as any[]).map((c) => ({
    id: c.id,
    name: c.name,
    frequency: c.frequency,
    status: c.status,
    entryFee: String(c.entry_fee ?? '0'),
    maxParticipants: Number(c.max_participants ?? 0),
    currentParticipants: Number(c.current_participants ?? 0),
    registrationOpensAt: c.registration_opens_at,
    registrationClosesAt: c.registration_closes_at,
    competitionStartsAt: c.competition_starts_at,
    competitionEndsAt: c.competition_ends_at,
    isPublished: c.is_published === true,
  }));

  // Paid prize settlement is currently disabled, so settled on-chain payouts are empty (0 USDC).
  const metrics = computeDashboardMetrics({
    authenticatedUserId: user.id,
    wallet,
    entries,
    payouts: [],
    competitions,
  });

  return {
    configured: true,
    userId: user.id,
    userEmail: user.email ?? null,
    squad,
    pointsWallet,
    metrics,
    dataErrors,
  };
}
