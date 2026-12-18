import 'server-only';

import { getSupabaseServerClient } from '@backend/supabase/server';
import { getCurrentUser } from '@backend/auth/guards';
import { isSupabaseConfigured } from '@/lib/config';
import { isTestCompetition } from '@shared/competitions/public-visibility';
import { isTierNumber, type TierNumber } from '@/lib/tiers';

export interface UserEntrySquadCoin {
  coinId: string;
  symbol: string;
  name: string;
  category: string;
  tier: TierNumber | null;
  fpPriceSnapshot: number;
  isCaptain: boolean;
  role: 'starter' | 'substitute';
}

export interface UserEntryPrizeClaim {
  amountBaseUnits: string;
  status: string;
  creditStatus: string;
  claimTxHash: string | null;
  claimedAt: string | null;
  creditedAt: string | null;
  creditError: string | null;
}

export interface UserCompetitionEntryRecord {
  id: string;
  competitionId: string;
  competitionName: string;
  competitionFrequency: string;
  competitionStatus: string;
  competitionStartsAt: string;
  competitionEndsAt: string;
  entryFeeBaseUnits: string;
  status: 'pending' | 'confirmed' | 'failed' | 'refunded' | string;
  finalScore: number | null;
  finalRank: number | null;
  txHash: string | null;
  createdAt: string;
  prizeClaim: UserEntryPrizeClaim | null;
  squad: {
    id: string;
    name: string | null;
    totalFp: number;
    isSnapshot: boolean;
    coins: UserEntrySquadCoin[];
  } | null;
}

export interface UserEntriesLoadResult {
  configured: boolean;
  userId: string | null;
  entries: UserCompetitionEntryRecord[];
  error: string | null;
}

export async function loadEntriesForCurrentUser(): Promise<UserEntriesLoadResult> {
  if (!isSupabaseConfigured()) {
    return { configured: false, userId: null, entries: [], error: 'Supabase is not configured.' };
  }

  try {
    const user = await getCurrentUser();
    if (!user) {
      return { configured: true, userId: null, entries: [], error: 'Authentication required.' };
    }
    const supabase = await getSupabaseServerClient();

    let entryRows: any[] | null = null;
    let entryErr: { message: string } | null = null;

    const withTestFlag = await supabase
      .from('entries')
      .select(
        'id,competition_id,squad_id,entry_stake,tx_hash,status,final_score,final_rank,created_at,competitions!entries_competition_id_fkey(id,name,description,is_test,frequency,status,entry_fee,competition_starts_at,competition_ends_at),squads!entries_squad_id_fkey(id,name,total_fp,is_snapshot)'
      )
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(100);

    if (withTestFlag.error && /is_test/i.test(withTestFlag.error.message)) {
      const fallback = await supabase
        .from('entries')
        .select(
          'id,competition_id,squad_id,entry_stake,tx_hash,status,final_score,final_rank,created_at,competitions!entries_competition_id_fkey(id,name,description,frequency,status,entry_fee,competition_starts_at,competition_ends_at),squads!entries_squad_id_fkey(id,name,total_fp,is_snapshot)'
        )
        .eq('user_id', user.id)
        .order('created_at', { ascending: false })
        .limit(100);
      entryRows = (fallback.data ?? []) as any[];
      entryErr = fallback.error;
    } else {
      entryRows = (withTestFlag.data ?? []) as any[];
      entryErr = withTestFlag.error;
    }

    if (entryErr) {
      return {
        configured: true,
        userId: user.id,
        entries: [],
        error: `Failed to load your entries: ${entryErr.message}`,
      };
    }

    const rawRows = (entryRows ?? []).filter((row) => {
      const comp = Array.isArray(row.competitions) ? row.competitions[0] : row.competitions;
      return !isTestCompetition({
        id: comp?.id ?? row.competition_id,
        description: comp?.description,
        is_test: comp?.is_test,
      });
    });
    const squadIds = [...new Set(rawRows.map((r) => r.squad_id).filter(Boolean))] as string[];
    const competitionIds = [...new Set(rawRows.map((r) => r.competition_id).filter(Boolean))] as string[];

    const coinsBySquadId = new Map<string, UserEntrySquadCoin[]>();
    const claimByCompetition = new Map<string, UserEntryPrizeClaim>();

    const [squadCoinResult, claimResult] = await Promise.all([
      (async () => {
        if (squadIds.length === 0) return { data: [] as any[], error: null as { message: string } | null };
        const withTier = await supabase
          .from('squad_coins')
          .select('squad_id,coin_id,category,tier,fp_price_snapshot,is_captain,role,coins(symbol,name)' as any)
          .in('squad_id', squadIds);
        if (withTier.error && /tier/i.test(withTier.error.message)) {
          return supabase
            .from('squad_coins')
            .select('squad_id,coin_id,category,fp_price_snapshot,is_captain,role,coins(symbol,name)' as any)
            .in('squad_id', squadIds);
        }
        return withTier;
      })(),
      (async () => {
        if (competitionIds.length === 0) return [] as any[];
        try {
          const withCredit = await supabase
            .from('competition_prize_claims')
            .select(
              'competition_id,amount_base_units,status,credit_status,claim_tx_hash,claimed_at,credited_at,credit_error'
            )
            .eq('user_id', user.id)
            .in('competition_id', competitionIds);
          const fallback =
            withCredit.error && /credit_status|credited_at|credit_error/i.test(withCredit.error.message)
              ? await supabase
                  .from('competition_prize_claims')
                  .select('competition_id,amount_base_units,status,claim_tx_hash,claimed_at')
                  .eq('user_id', user.id)
                  .in('competition_id', competitionIds)
              : null;
          return (fallback?.data ?? withCredit.data ?? []) as any[];
        } catch {
          return [] as any[];
        }
      })(),
    ]);

    if (squadCoinResult.error) {
      return {
        configured: true,
        userId: user.id,
        entries: [],
        error: `Failed to load entry squad snapshots: ${squadCoinResult.error.message}`,
      };
    }

    for (const sc of (squadCoinResult.data ?? []) as any[]) {
      const coinMeta = Array.isArray(sc.coins) ? sc.coins[0] : sc.coins;
      const list = coinsBySquadId.get(sc.squad_id) ?? [];
      list.push({
        coinId: sc.coin_id,
        symbol: coinMeta?.symbol ?? 'UNKNOWN',
        name: coinMeta?.name ?? sc.coin_id,
        category: sc.category,
        tier: isTierNumber(sc.tier) ? sc.tier : null,
        fpPriceSnapshot: Number(sc.fp_price_snapshot ?? 0),
        isCaptain: sc.is_captain === true,
        role: sc.role === 'substitute' ? 'substitute' : 'starter',
      });
      coinsBySquadId.set(sc.squad_id, list);
    }

    for (const [, list] of coinsBySquadId) {
      list.sort(
        (a, b) =>
          (a.tier ?? 99) - (b.tier ?? 99) ||
          Number(b.isCaptain) - Number(a.isCaptain) ||
          b.fpPriceSnapshot - a.fpPriceSnapshot
      );
    }

    for (const c of claimResult) {
      claimByCompetition.set(String(c.competition_id), {
        amountBaseUnits: String(c.amount_base_units ?? '0'),
        status: String(c.status ?? 'claimable'),
        creditStatus: String(c.credit_status ?? 'not_credited'),
        claimTxHash: c.claim_tx_hash ?? null,
        claimedAt: c.claimed_at ?? null,
        creditedAt: c.credited_at ?? null,
        creditError: c.credit_error ?? null,
      });
    }

    const entries: UserCompetitionEntryRecord[] = rawRows.map((row) => {
      const comp = Array.isArray(row.competitions) ? row.competitions[0] : row.competitions;
      const sq = Array.isArray(row.squads) ? row.squads[0] : row.squads;
      const parsedScore =
        row.final_score !== null && row.final_score !== undefined ? Number(row.final_score) : null;
      return {
        id: row.id,
        competitionId: row.competition_id,
        competitionName: comp?.name ?? 'Competition',
        competitionFrequency: comp?.frequency ?? 'weekly',
        competitionStatus: comp?.status ?? 'upcoming',
        competitionStartsAt: comp?.competition_starts_at ?? row.created_at,
        competitionEndsAt: comp?.competition_ends_at ?? row.created_at,
        entryFeeBaseUnits: String(row.entry_stake ?? comp?.entry_fee ?? '0'),
        status: row.status,
        finalScore: parsedScore !== null && Number.isFinite(parsedScore) ? parsedScore : null,
        finalRank: typeof row.final_rank === 'number' ? row.final_rank : null,
        txHash: row.tx_hash ?? null,
        createdAt: row.created_at,
        prizeClaim: claimByCompetition.get(row.competition_id) ?? null,
        squad: sq
          ? {
              id: sq.id,
              name: sq.name ?? null,
              totalFp: Number(sq.total_fp ?? 0),
              isSnapshot: sq.is_snapshot === true,
              coins: coinsBySquadId.get(sq.id) ?? [],
            }
          : null,
      };
    });

    return {
      configured: true,
      userId: user.id,
      entries,
      error: null,
    };
  } catch (err) {
    return {
      configured: true,
      userId: null,
      entries: [],
      error: err instanceof Error ? err.message : 'Unable to load entries.',
    };
  }
}
