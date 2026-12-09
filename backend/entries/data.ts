import 'server-only';

import { getSupabaseServerClient } from '@backend/supabase/server';
import { isSupabaseConfigured } from '@/lib/config';

export interface UserEntrySquadCoin {
  coinId: string;
  symbol: string;
  name: string;
  category: string;
  fpPriceSnapshot: number;
  isCaptain: boolean;
  role: 'starter' | 'substitute';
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
    const supabase = await getSupabaseServerClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { configured: true, userId: null, entries: [], error: 'Authentication required.' };
    }

    const { data: entryRows, error: entryErr } = await supabase
      .from('entries')
      .select(
        'id,competition_id,squad_id,entry_stake,tx_hash,status,final_score,final_rank,created_at,competitions!entries_competition_id_fkey(name,frequency,status,entry_fee,competition_starts_at,competition_ends_at),squads!entries_squad_id_fkey(id,name,total_fp,is_snapshot)'
      )
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(100);

    if (entryErr) {
      return {
        configured: true,
        userId: user.id,
        entries: [],
        error: `Failed to load your entries: ${entryErr.message}`,
      };
    }

    const rawRows = (entryRows ?? []) as any[];
    const squadIds = [...new Set(rawRows.map((r) => r.squad_id).filter(Boolean))] as string[];

    const coinsBySquadId = new Map<string, UserEntrySquadCoin[]>();
    if (squadIds.length > 0) {
      const { data: squadCoinRows, error: scErr } = await supabase
        .from('squad_coins')
        .select('squad_id,coin_id,category,fp_price_snapshot,is_captain,role,coins(symbol,name)' as any)
        .in('squad_id', squadIds);

      if (scErr) {
        return {
          configured: true,
          userId: user.id,
          entries: [],
          error: `Failed to load entry squad snapshots: ${scErr.message}`,
        };
      }

      for (const sc of (squadCoinRows ?? []) as any[]) {
        const coinMeta = Array.isArray(sc.coins) ? sc.coins[0] : sc.coins;
        const list = coinsBySquadId.get(sc.squad_id) ?? [];
        list.push({
          coinId: sc.coin_id,
          symbol: coinMeta?.symbol ?? 'UNKNOWN',
          name: coinMeta?.name ?? sc.coin_id,
          category: sc.category,
          fpPriceSnapshot: Number(sc.fp_price_snapshot ?? 0),
          isCaptain: sc.is_captain === true,
          role: sc.role === 'substitute' ? 'substitute' : 'starter',
        });
        coinsBySquadId.set(sc.squad_id, list);
      }

      for (const [, list] of coinsBySquadId) {
        list.sort(
          (a, b) =>
            Number(b.isCaptain) - Number(a.isCaptain) ||
            Number(a.role === 'substitute') - Number(b.role === 'substitute') ||
            b.fpPriceSnapshot - a.fpPriceSnapshot
        );
      }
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
