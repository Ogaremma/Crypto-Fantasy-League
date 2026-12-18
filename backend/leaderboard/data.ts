import 'server-only';

import { getSupabaseServerClient } from '@backend/supabase/server';
import { getCurrentUser } from '@backend/auth/guards';
import { isSupabaseConfigured } from '@/lib/config';
import { filterPublicCompetitions } from '@shared/competitions/public-visibility';

export type LeaderboardEntry = {
  rank: number | null;
  userId: string;
  username: string | null;
  totalScore: number;
  scoredAt: string;
  squadName: string | null;
  captainSymbol: string | null;
  isCurrentUser: boolean;
  breakdown: Array<{ coinId: string; symbol: string | null; points: number; pctChange: number; isCaptain: boolean }>;
};

export type LeaderboardCompetition = {
  id: string;
  name: string;
  status: string;
  startsAt: string;
  endsAt: string;
  entryCount: number | null;
};

export type LeaderboardLoadResult = {
  configured: boolean;
  competitions: LeaderboardCompetition[];
  selectedCompetitionId: string | null;
  entries: LeaderboardEntry[];
  currentUserRank: number | null;
  error: string | null;
};

function n(v: unknown): number {
  const num = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(num) ? num : 0;
}

export async function loadLeaderboard(
  competitionId?: string,
  options?: { strictCompetitionId?: boolean }
): Promise<LeaderboardLoadResult> {
  if (!isSupabaseConfigured()) {
    return { configured: false, competitions: [], selectedCompetitionId: null, entries: [], currentUserRank: null, error: 'Supabase is not configured.' };
  }

  const [user, supabase] = await Promise.all([getCurrentUser(), getSupabaseServerClient()]);

  const { data: comps, error: compErr } = await supabase
    .from('competitions')
    .select('*')
    .eq('is_published', true)
    .in('status', ['in_progress', 'registration_closed', 'completed', 'settled'])
    .order('competition_ends_at', { ascending: false })
    .limit(30);
  if (compErr) {
    return { configured: true, competitions: [], selectedCompetitionId: null, entries: [], currentUserRank: null, error: `Failed to load competitions: ${compErr.message}` };
  }

  const competitions: LeaderboardCompetition[] = filterPublicCompetitions((comps ?? []) as any[]).map((c) => ({
    id: c.id,
    name: c.name,
    status: c.status,
    startsAt: c.competition_starts_at,
    endsAt: c.competition_ends_at,
    entryCount: c.current_participants ?? null,
  }));

  const selectedCompetitionId = competitionId
    ? competitions.some((c) => c.id === competitionId)
      ? competitionId
      : options?.strictCompetitionId
        ? null
        : (competitions[0]?.id ?? null)
    : (competitions[0]?.id ?? null);

  if (!selectedCompetitionId) {
    return { configured: true, competitions, selectedCompetitionId: null, entries: [], currentUserRank: null, error: null };
  }

  const { data: scores, error: scoreErr } = await supabase
    .from('competition_scores')
    .select('id,user_id,rank,total_score,scored_at,squad_id')
    .eq('competition_id', selectedCompetitionId)
    .order('rank', { ascending: true, nullsFirst: false })
    .order('total_score', { ascending: false })
    .order('scored_at', { ascending: true });
  if (scoreErr) {
    return { configured: true, competitions, selectedCompetitionId, entries: [], currentUserRank: null, error: `Failed to load scores: ${scoreErr.message}` };
  }

  const scoreRows = (scores ?? []) as Array<{id:string;user_id:string;rank:number|null;total_score:number|string;scored_at:string;squad_id:string}>;
  const userIds = [...new Set(scoreRows.map((s) => s.user_id))];
  const squadIds = [...new Set(scoreRows.map((s) => s.squad_id))];
  const scoreIds = scoreRows.map((s) => s.id);

  const [profilesRes, squadsRes, breakdownRes] = await Promise.all([
    userIds.length ? supabase.from('profiles').select('id,username').in('id', userIds) : Promise.resolve({ data: [], error: null } as any),
    squadIds.length ? supabase.from('squads').select('id,name,captain_coin_id').in('id', squadIds) : Promise.resolve({ data: [], error: null } as any),
    scoreIds.length ? supabase.from('competition_score_breakdown').select('competition_score_id,coin_id,is_captain,points,pct_change,coins(symbol)').in('competition_score_id', scoreIds) : Promise.resolve({ data: [], error: null } as any),
  ]);

  if (profilesRes.error) return { configured: true, competitions, selectedCompetitionId, entries: [], currentUserRank: null, error: `Failed to load profiles: ${profilesRes.error.message}` };
  if (squadsRes.error) return { configured: true, competitions, selectedCompetitionId, entries: [], currentUserRank: null, error: `Failed to load squads: ${squadsRes.error.message}` };
  if (breakdownRes.error) return { configured: true, competitions, selectedCompetitionId, entries: [], currentUserRank: null, error: `Failed to load score breakdown: ${breakdownRes.error.message}` };

  const usernameById = new Map(((profilesRes.data ?? []) as any[]).map((p) => [p.id, p.username ?? null]));
  const squadById = new Map(((squadsRes.data ?? []) as any[]).map((s) => [s.id, s]));
  const breakdownByScore = new Map<string, LeaderboardEntry['breakdown']>();
  for (const b of (breakdownRes.data ?? []) as any[]) {
    const list = breakdownByScore.get(b.competition_score_id) ?? [];
    const sym = Array.isArray(b.coins) ? b.coins[0]?.symbol ?? null : b.coins?.symbol ?? null;
    list.push({ coinId: b.coin_id, symbol: sym, points: n(b.points), pctChange: n(b.pct_change), isCaptain: b.is_captain === true });
    breakdownByScore.set(b.competition_score_id, list);
  }
  for (const [k, list] of breakdownByScore.entries()) {
    list.sort((a,b) => Number(b.isCaptain) - Number(a.isCaptain) || b.points - a.points);
    breakdownByScore.set(k, list);
  }

  const entries: LeaderboardEntry[] = scoreRows.map((s) => {
    const squad = squadById.get(s.squad_id);
    const breakdown = breakdownByScore.get(s.id) ?? [];
    const captain = breakdown.find((b) => b.isCaptain);
    return {
      rank: s.rank,
      userId: s.user_id,
      username: usernameById.get(s.user_id) ?? null,
      totalScore: n(s.total_score),
      scoredAt: s.scored_at,
      squadName: squad?.name ?? null,
      captainSymbol: captain?.symbol ?? null,
      isCurrentUser: user?.id === s.user_id,
      breakdown,
    };
  });

  const currentUserRank = entries.find((e) => e.isCurrentUser)?.rank ?? null;
  return { configured: true, competitions, selectedCompetitionId, entries, currentUserRank, error: null };
}
