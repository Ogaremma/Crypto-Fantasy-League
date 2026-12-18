import 'server-only';

import { getSupabaseServerClient } from '@backend/supabase/server';
import { getCurrentUser } from '@backend/auth/guards';
import { isSupabaseConfigured } from '@/lib/config';
import { TEAM_BUDGET } from '@/lib/tiers';
import { loadDraftSquadForCurrentUser, type DraftSquadLoadResult } from '@backend/squad/data';
import { loadPointsWalletForCurrentUser, type PointsWalletSnapshot } from '@backend/wallet/data';
import {
  loadCustodialUsdcWalletForCurrentUser,
  type CustodialUsdcWalletSnapshot,
} from '@backend/custodial-usdc/service';
import { loadNotificationsForCurrentUser, type UserNotification } from '@backend/notifications/data';
import {
  getLivePricesByProviderIds,
  getTrendingEligibleAssets,
  type CatalogueAsset,
} from '@backend/market-data/catalogue';
import {
  filterPublicCompetitions,
  isTestCompetition,
} from '@shared/competitions/public-visibility';
import {
  computeDashboardMetrics,
  type DashboardCompetitionInput,
  type DashboardEntryInput,
  type DashboardMetrics,
  type DashboardWalletInput,
} from '@/lib/dashboard-stats';

export interface DashboardJoinedCompetition {
  entryId: string;
  competitionId: string;
  competitionName: string;
  frequency: string;
  competitionStatus: string;
  entryStatus: string;
  registrationClosesAt: string | null;
  competitionStartsAt: string | null;
  competitionEndsAt: string | null;
  finalRank: number | null;
  finalScore: number | null;
}

export interface DashboardRankSummary {
  latestRank: number | null;
  previousRank: number | null;
  rankDelta: number | null; // positive = moved up (e.g., #5 -> #2 = +3)
  bestRank: number | null;
  scoredCompetitionsCount: number;
  recentScores: Array<{
    competitionId: string;
    competitionName: string;
    rank: number | null;
    totalScore: number;
    scoredAt: string;
  }>;
}

export interface DashboardSquadPerformance {
  available: boolean;
  isStale: boolean;
  weightedChange24hPct: number | null;
  captainSymbol: string | null;
  captainChange24hPct: number | null;
  captainBoostedChange24hPct: number | null;
  pricedCoinCount: number;
  totalCoinCount: number;
  byCoinId: Record<string, { priceUsd: number | null; change24hPct: number | null }>;
}

export interface DashboardMarketPulseData {
  assets: CatalogueAsset[];
  fetchedAt: string | null;
  isStale: boolean;
}

export interface DashboardDataResult {
  configured: boolean;
  userId: string | null;
  userEmail: string | null;
  squad: DraftSquadLoadResult;
  pointsWallet: PointsWalletSnapshot;
  custodialUsdc: CustodialUsdcWalletSnapshot | null;
  metrics: DashboardMetrics | null;
  joinedCompetitions: DashboardJoinedCompetition[];
  rankSummary: DashboardRankSummary;
  squadPerformance: DashboardSquadPerformance;
  marketPulse: DashboardMarketPulseData;
  notifications: UserNotification[];
  unreadNotificationsCount: number;
  dataErrors: string[];
}

const EMPTY_RANK_SUMMARY: DashboardRankSummary = {
  latestRank: null,
  previousRank: null,
  rankDelta: null,
  bestRank: null,
  scoredCompetitionsCount: 0,
  recentScores: [],
};

const EMPTY_SQUAD_PERF: DashboardSquadPerformance = {
  available: false,
  isStale: false,
  weightedChange24hPct: null,
  captainSymbol: null,
  captainChange24hPct: null,
  captainBoostedChange24hPct: null,
  pricedCoinCount: 0,
  totalCoinCount: 0,
  byCoinId: {},
};

const EMPTY_PULSE: DashboardMarketPulseData = {
  assets: [],
  fetchedAt: null,
  isStale: false,
};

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
        availableFp: TEAM_BUDGET,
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
      custodialUsdc: null,
      metrics: null,
      joinedCompetitions: [],
      rankSummary: EMPTY_RANK_SUMMARY,
      squadPerformance: EMPTY_SQUAD_PERF,
      marketPulse: EMPTY_PULSE,
      notifications: [],
      unreadNotificationsCount: 0,
      dataErrors: ['Supabase is not configured.'],
    };
  }

  const user = await getCurrentUser();
  if (!user) {
    return {
      configured: true,
      userId: null,
      userEmail: null,
      squad: {
        configured: true,
        mode: 'unavailable',
        coins: [],
        draftSquad: null,
        availableFp: TEAM_BUDGET,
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
      custodialUsdc: null,
      metrics: null,
      joinedCompetitions: [],
      rankSummary: EMPTY_RANK_SUMMARY,
      squadPerformance: EMPTY_SQUAD_PERF,
      marketPulse: EMPTY_PULSE,
      notifications: [],
      unreadNotificationsCount: 0,
      dataErrors: ['Authentication required.'],
    };
  }

  const supabase = await getSupabaseServerClient();

  // Batch all user-scoped DB queries and the single shared cached market pulse in parallel.
  // `syncTiers: false` keeps dashboard SSR fast (never stalls on CoinGecko/100-row writes).
  const [
    squad,
    pointsWallet,
    custodialUsdc,
    notifRes,
    walletRes,
    entriesQueryRes,
    competitionsRes,
    scoresRes,
    pulseRes,
  ] = await Promise.all([
    loadDraftSquadForCurrentUser({ syncTiers: false }),
    loadPointsWalletForCurrentUser(),
    loadCustodialUsdcWalletForCurrentUser().catch(() => null),
    loadNotificationsForCurrentUser(10),
    supabase
      .from('wallet_accounts')
      .select('user_id,address,status')
      .eq('user_id', user.id)
      .maybeSingle(),
    (async () => {
      const withFlag = await supabase
        .from('entries')
        .select(
          'id,user_id,competition_id,status,final_rank,final_score,created_at,competitions!entries_competition_id_fkey(id,name,frequency,description,is_test,status,registration_closes_at,competition_starts_at,competition_ends_at)'
        )
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(50);
      if (withFlag.error && /is_test/i.test(withFlag.error.message)) {
        return supabase
          .from('entries')
          .select(
            'id,user_id,competition_id,status,final_rank,final_score,created_at,competitions!entries_competition_id_fkey(id,name,frequency,description,status,registration_closes_at,competition_starts_at,competition_ends_at)'
          )
          .eq('user_id', user.id)
          .order('created_at', { ascending: false })
          .limit(50);
      }
      return withFlag;
    })(),
    supabase
      .from('competitions')
      .select('*')
      .eq('is_published', true)
      .not('status', 'in', '("cancelled","paused")')
      .order('competition_starts_at', { ascending: true })
      .limit(50),
    supabase
      .from('competition_scores')
      .select('competition_id,rank,total_score,scored_at,competitions!competition_scores_competition_id_fkey(id,name,description)')
      .eq('user_id', user.id)
      .order('scored_at', { ascending: false })
      .limit(10),
    getTrendingEligibleAssets(6).catch(() => EMPTY_PULSE),
  ]);

  const dataErrors: string[] = [];
  if (walletRes.error) dataErrors.push(`Wallet lookup: ${walletRes.error.message}`);
  if (entriesQueryRes.error) dataErrors.push(`Entries lookup: ${entriesQueryRes.error.message}`);
  if (competitionsRes.error) dataErrors.push(`Competitions lookup: ${competitionsRes.error.message}`);

  const custodialAvailable =
    custodialUsdc && custodialUsdc.schemaAvailable
      ? custodialUsdc.availableBaseUnits
      : null;

  const wallet: DashboardWalletInput | null = walletRes.data
    ? {
        userId: walletRes.data.user_id,
        address: walletRes.data.address,
        status: walletRes.data.status,
        verifiedOnChainUsdcBaseUnits: custodialAvailable,
      }
    : custodialUsdc && custodialUsdc.schemaAvailable && custodialUsdc.depositAddress
      ? {
          userId: user.id,
          address: custodialUsdc.depositAddress,
          status: 'ready',
          verifiedOnChainUsdcBaseUnits: custodialAvailable,
        }
      : null;

  const visibleEntryRows = ((entriesQueryRes.data ?? []) as any[]).filter((row) => {
    const comp = Array.isArray(row.competitions) ? row.competitions[0] : row.competitions;
    return !isTestCompetition({
      id: comp?.id ?? row.competition_id,
      description: comp?.description,
      is_test: comp?.is_test,
    });
  });

  const entries: DashboardEntryInput[] = visibleEntryRows.map((row) => {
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

  const joinedCompetitions: DashboardJoinedCompetition[] = visibleEntryRows.slice(0, 8).map((row) => {
    const comp = Array.isArray(row.competitions) ? row.competitions[0] : row.competitions;
    const score =
      row.final_score !== null && row.final_score !== undefined && Number.isFinite(Number(row.final_score))
        ? Number(row.final_score)
        : null;
    return {
      entryId: row.id,
      competitionId: row.competition_id,
      competitionName: comp?.name ?? 'Competition',
      frequency: comp?.frequency ?? 'weekly',
      competitionStatus: comp?.status ?? 'upcoming',
      entryStatus: row.status,
      registrationClosesAt: comp?.registration_closes_at ?? null,
      competitionStartsAt: comp?.competition_starts_at ?? null,
      competitionEndsAt: comp?.competition_ends_at ?? null,
      finalRank: typeof row.final_rank === 'number' ? row.final_rank : null,
      finalScore: score,
    };
  });

  // Real rank & movement across scored public competitions
  const visibleScores = ((scoresRes.data ?? []) as any[]).filter((s) => {
    const comp = Array.isArray(s.competitions) ? s.competitions[0] : s.competitions;
    return !isTestCompetition({ id: comp?.id ?? s.competition_id, description: comp?.description });
  });
  const numericRanks = visibleScores
    .map((s) => (typeof s.rank === 'number' ? s.rank : null))
    .filter((r): r is number => r !== null);
  const latestRank = numericRanks[0] ?? null;
  const previousRank = numericRanks[1] ?? null;
  const rankDelta = latestRank !== null && previousRank !== null ? previousRank - latestRank : null;
  const bestRank = numericRanks.length > 0 ? Math.min(...numericRanks) : null;

  const rankSummary: DashboardRankSummary = {
    latestRank,
    previousRank,
    rankDelta,
    bestRank,
    scoredCompetitionsCount: visibleScores.length,
    recentScores: visibleScores.slice(0, 5).map((s) => {
      const comp = Array.isArray(s.competitions) ? s.competitions[0] : s.competitions;
      return {
        competitionId: s.competition_id,
        competitionName: comp?.name ?? 'Competition',
        rank: typeof s.rank === 'number' ? s.rank : null,
        totalScore: Number(s.total_score ?? 0),
        scoredAt: s.scored_at,
      };
    }),
  };

  // Real 24h weighted performance for the user's current five-tier team, reusing the
  // centralized cached top-250 market snapshot (0 extra CoinGecko requests for top-250 coins).
  let squadPerformance: DashboardSquadPerformance = EMPTY_SQUAD_PERF;
  const typedSquad: DraftSquadLoadResult = squad;
  if (typedSquad.draftSquad && typedSquad.draftSquad.coins.length > 0) {
    const coinById = new Map(typedSquad.coins.map((c) => [c.id, c]));
    const scoringPicks = typedSquad.draftSquad.coins.filter((c) => c.role !== 'substitute');
    const providerIds = [
      ...new Set(
        typedSquad.draftSquad.coins
          .map((pick) => coinById.get(pick.coinId)?.coingeckoId)
          .filter((v): v is string => Boolean(v))
      ),
    ];

    if (providerIds.length > 0) {
      try {
        const { byProviderId, isStale } = await getLivePricesByProviderIds(providerIds);
        const byCoinId: Record<string, { priceUsd: number | null; change24hPct: number | null }> = {};

        let weightedSum = 0;
        let pricedCoinCount = 0;
        let captainSymbol: string | null = null;
        let captainChange24hPct: number | null = null;

        for (const pick of typedSquad.draftSquad.coins) {
          const coinMeta = coinById.get(pick.coinId);
          const live = coinMeta?.coingeckoId ? byProviderId.get(coinMeta.coingeckoId) : undefined;
          if (pick.isCaptain) {
            captainSymbol = coinMeta?.symbol ?? null;
          }
          if (live) {
            byCoinId[pick.coinId] = {
              priceUsd: live.currentPriceUsd,
              change24hPct: live.change24hPct,
            };
            if (pick.role !== 'substitute' && live.change24hPct !== null) {
              const weight = pick.isCaptain ? 2 : 1;
              weightedSum += live.change24hPct * weight;
              pricedCoinCount += 1;
              if (pick.isCaptain) {
                captainChange24hPct = live.change24hPct;
              }
            }
          }
        }
        squadPerformance = {
          available: pricedCoinCount > 0,
          isStale,
          weightedChange24hPct: pricedCoinCount > 0 ? weightedSum : null,
          captainSymbol,
          captainChange24hPct,
          captainBoostedChange24hPct: captainChange24hPct !== null ? captainChange24hPct * 2 : null,
          pricedCoinCount,
          totalCoinCount: scoringPicks.length,
          byCoinId,
        };
      } catch {
        squadPerformance = {
          ...EMPTY_SQUAD_PERF,
          totalCoinCount: scoringPicks.length,
        };
      }
    }
  }

  const competitions: DashboardCompetitionInput[] = filterPublicCompetitions(
    (competitionsRes.data ?? []) as any[]
  ).map((c) => ({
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
    custodialUsdc,
    metrics,
    joinedCompetitions,
    rankSummary,
    squadPerformance,
    marketPulse: {
      assets: pulseRes.assets,
      fetchedAt: pulseRes.fetchedAt,
      isStale: pulseRes.isStale,
    },
    notifications: notifRes.notifications,
    unreadNotificationsCount: notifRes.unreadCount,
    dataErrors,
  };
}
