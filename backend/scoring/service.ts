import 'server-only';

import { getSupabaseServiceClient } from '@backend/supabase/server';
import {
  resolveScoringFormulaVersion,
  scoreSquad,
  type PriceSnapshotInput,
} from '@/lib/scoring';

type CompetitionRow = {
  id: string;
  status: string;
  competition_starts_at: string;
  competition_ends_at: string;
  scoring_version?: string | null;
};

type EntryRow = { id: string; user_id: string; squad_id: string; competition_id: string; status: string };
type SquadCoinRow = { coin_id: string; is_captain: boolean; role?: 'starter' | 'substitute' | null; coins?: { symbol: string } | { symbol: string }[] | null };
type SnapshotRow = {
  id: string;
  coin_id: string;
  competition_id: string | null;
  snapshot_type: 'opening' | 'closing';
  price_usd: string | number;
  timestamp: string;
  source: string;
  is_fresh: boolean;
  is_valid?: boolean | null;
};

type SquadRow = {
  id: string;
  user_id: string;
  competition_id: string | null;
  is_snapshot: boolean;
};

export type ScoreCompetitionResult = {
  competitionId: string;
  scoredEntries: number;
  skippedEntries: number;
  excludedEntries: number;
  failures: Array<{ entryId: string; reason: string }>;
  exclusions: Array<{ entryId: string; reason: string }>;
};

function asNumber(v: string | number): number {
  return typeof v === 'number' ? v : Number(v);
}

function symbolOf(row: SquadCoinRow): string | undefined {
  const c = row.coins;
  if (!c) return undefined;
  if (Array.isArray(c)) return c[0]?.symbol;
  return c.symbol;
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : 'Unknown scoring error';
}

/**
 * Recomputes denormalized profile stats from source-of-truth tables.
 * Idempotent so scoring retries and re-scores never double count.
 */
async function refreshProfileCompetitionCounters(
  supabase: ReturnType<typeof getSupabaseServiceClient>,
  userIds: string[]
): Promise<void> {
  for (const userId of [...new Set(userIds)]) {
    const { data: entryRows, error: entryErr } = await supabase
      .from('entries')
      .select('competition_id')
      .eq('user_id', userId)
      .eq('status', 'confirmed');
    if (entryErr) throw new Error(`Failed to load entries for profile counters: ${entryErr.message}`);

    const competitionIds = [...new Set((entryRows ?? []).map((row) => row.competition_id))];
    let competitionsEntered = 0;
    if (competitionIds.length > 0) {
      const { data: finalized, error: compErr } = await supabase
        .from('competitions')
        .select('id')
        .in('id', competitionIds)
        .in('status', ['completed', 'settled']);
      if (compErr) throw new Error(`Failed to load competitions for profile counters: ${compErr.message}`);
      competitionsEntered = (finalized ?? []).length;
    }

    const { count: competitionsWon, error: wonErr } = await supabase
      .from('competition_scores' as any)
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('rank', 1);
    if (wonErr) throw new Error(`Failed to count wins for profile counters: ${wonErr.message}`);

    const { error: updateErr } = await supabase
      .from('profiles')
      .update({ competitions_entered: competitionsEntered, competitions_won: competitionsWon ?? 0 })
      .eq('id', userId);
    if (updateErr) throw new Error(`Failed to update profile counters: ${updateErr.message}`);
  }
}

/**
 * Scores a competition using recorded opening/closing price snapshots only.
 * Idempotent: existing score rows are not duplicated; wallet credit uses idempotency key.
 * Fails safely when required snapshots are missing/invalid.
 */
export async function scoreCompetitionById(competitionId: string): Promise<ScoreCompetitionResult> {
  const supabase = getSupabaseServiceClient();

  const { data: comp, error: compErr } = await supabase
    .from('competitions')
    .select('id,status,competition_starts_at,competition_ends_at,scoring_version' as any)
    .eq('id', competitionId)
    .single<CompetitionRow>();
  if (compErr || !comp) throw new Error(`Competition not found: ${compErr?.message ?? competitionId}`);

  // Always respect the competition's stored scoring_version (defaults to pct_change_v1).
  const scoringVersion = resolveScoringFormulaVersion(comp.scoring_version);

  const now = Date.now();
  const endsAt = Date.parse(comp.competition_ends_at);
  if (!Number.isFinite(endsAt)) throw new Error('Competition end timestamp is invalid');
  if (now < endsAt) {
    throw new Error('Competition has not ended yet; scoring requires the competition end timestamp to have passed (UTC).');
  }
  if (!['completed', 'settled', 'in_progress', 'registration_closed'].includes(comp.status)) {
    throw new Error(`Competition status ${comp.status} is not eligible for scoring`);
  }

  const { data: entries, error: entriesErr, count } = await supabase
    .from('entries')
    .select('id,user_id,squad_id,competition_id,status', { count: 'exact' })
    .eq('competition_id', competitionId)
    .in('status', ['confirmed', 'pending'])
    .returns<EntryRow[]>();
  if (entriesErr) throw new Error(`Failed to load entries: ${entriesErr.message}`);
  if (!entries || count !== entries.length) throw new Error('Scoring requires the complete entry list.');
  if (entries.some(entry => entry.status === 'pending')) {
    throw new Error('Scoring requires all pending entries to be reconciled.');
  }

  const result: ScoreCompetitionResult = { competitionId, scoredEntries: 0, skippedEntries: 0, excludedEntries: 0, failures: [], exclusions: [] };

  for (const entry of entries ?? []) {
    try {
      const { data: existing } = await supabase
        .from('competition_scores' as any)
        .select('id,total_score')
        .eq('competition_id', competitionId)
        .eq('user_id', entry.user_id)
        .maybeSingle<{ id: string; total_score: number | string }>();

      if (existing?.id) {
        // Repair path: ensure wallet credit exists (idempotent RPC makes this safe).
        const total = typeof existing.total_score === 'number' ? existing.total_score : Number(existing.total_score);
        const { error: walletErr } = await supabase.rpc('apply_points_ledger_entry' as any, {
          p_user_id: entry.user_id,
          p_delta: total,
          p_reason: 'competition_score',
          p_idempotency_key: `competition_score:${competitionId}:${entry.user_id}`,
          p_competition_id: competitionId,
          p_competition_score_id: existing.id,
          p_metadata: { scoringVersion, entryId: entry.id, repaired: true },
          p_created_by: null,
        });
        if (walletErr) throw new Error(`Existing score found but wallet credit could not be applied: ${walletErr.message}`);
        result.skippedEntries++;
        continue;
      }

      const { data: squad, error: squadErr } = await supabase
        .from('squads')
        .select('id,user_id,competition_id,is_snapshot')
        .eq('id', entry.squad_id)
        .maybeSingle<SquadRow>();
      if (squadErr) throw new Error(`Failed to load squad: ${squadErr.message}`);
      if (!squad) throw new Error('Squad not found for entry');
      if (squad.is_snapshot !== true) throw new Error('Entry squad is not a locked snapshot (is_snapshot=false)');
      if (squad.competition_id !== competitionId) throw new Error('Entry squad belongs to a different competition');
      if (squad.user_id !== entry.user_id) throw new Error('Entry squad does not belong to the entry user');

      const { data: squadCoins, error: scErr } = await supabase
        .from('squad_coins')
        .select('coin_id,is_captain,role,coins(symbol)' as any)
        .eq('squad_id', entry.squad_id)
        .returns<SquadCoinRow[]>();
      if (scErr) throw new Error(`Failed to load squad coins: ${scErr.message}`);
      if (!squadCoins || squadCoins.length === 0) throw new Error('Squad has no coins');

      const coinIds = squadCoins.map((c) => c.coin_id);
      const { data: snaps, error: snapErr } = await supabase
        .from('price_snapshots')
        .select('id,coin_id,competition_id,snapshot_type,price_usd,timestamp,source,is_fresh,is_valid')
        .eq('competition_id', competitionId)
        .in('coin_id', coinIds)
        .in('snapshot_type', ['opening', 'closing'])
        .returns<SnapshotRow[]>();
      if (snapErr) throw new Error(`Failed to load price snapshots: ${snapErr.message}`);

      const snapshots: PriceSnapshotInput[] = [];
      for (const s of snaps ?? []) {
        const priceUsd = asNumber(s.price_usd);
        if (!Number.isFinite(priceUsd) || priceUsd <= 0) {
          throw new Error(`Invalid snapshot price for coin ${s.coin_id} (${s.snapshot_type})`);
        }
        if (s.is_fresh === false || s.is_valid === false) {
          throw new Error(`Snapshot marked stale/invalid for coin ${s.coin_id} (${s.snapshot_type})`);
        }
        if (s.competition_id !== competitionId) {
          throw new Error(`Snapshot ${s.id} does not belong to competition ${competitionId}`);
        }
        snapshots.push({
          coinId: s.coin_id,
          priceUsd,
          capturedAt: new Date(s.timestamp).toISOString(),
          source: s.source,
          snapshotId: s.id,
          competitionId: s.competition_id ?? competitionId,
          snapshotType: s.snapshot_type,
          isValid: true,
        });
      }

      // Ensure every squad coin has both snapshots before scoring.
      for (const coin of squadCoins) {
        if (!snapshots.some((s) => s.coinId === coin.coin_id && s.snapshotType === 'opening') ||
            !snapshots.some((s) => s.coinId === coin.coin_id && s.snapshotType === 'closing')) {
          throw new Error(`Missing opening/closing snapshot for coin ${coin.coin_id}; scoring cannot use current prices`);
        }
      }

      const scored = scoreSquad({
        coins: squadCoins.map((c) => ({
          coinId: c.coin_id,
          symbol: symbolOf(c),
          isCaptain: c.is_captain === true,
          role: c.role === 'substitute' ? 'substitute' : 'starter',
        })),
        snapshots,
        scoringVersion,
      });

      const { data: scoreRow, error: scoreErr } = await supabase
        .from('competition_scores' as any)
        .insert({
          competition_id: competitionId,
          user_id: entry.user_id,
          squad_id: entry.squad_id,
          entry_id: entry.id,
          total_score: scored.totalPoints,
          scoring_version: scoringVersion,
          scored_at: new Date().toISOString(),
          metadata: { source: 'server-scoring-service', coinCount: squadCoins.length },
        })
        .select('id')
        .single<{ id: string }>();
      if (scoreErr || !scoreRow) throw new Error(`Failed to persist competition score: ${scoreErr?.message ?? 'unknown'}`);

      const breakdownRows = scored.breakdown.map((b) => ({
        competition_score_id: scoreRow.id,
        coin_id: b.coinId,
        is_captain: b.isCaptain,
        start_price_usd: b.startPriceUsd,
        end_price_usd: b.endPriceUsd,
        start_snapshot_id: b.startSnapshotId ?? null,
        end_snapshot_id: b.endSnapshotId ?? null,
        pct_change: b.pctChange,
        base_points: b.basePoints,
        multiplier: b.multiplier,
        points: b.points,
        captured_start_at: b.startCapturedAt,
        captured_end_at: b.endCapturedAt,
        source: b.source,
        scoring_version: b.scoringVersion,
      }));

      const { error: bdErr } = await supabase.from('competition_score_breakdown' as any).insert(breakdownRows);
      if (bdErr) throw new Error(`Failed to persist score breakdown: ${bdErr.message}`);

      const { error: walletErr } = await supabase.rpc('apply_points_ledger_entry' as any, {
        p_user_id: entry.user_id,
        p_delta: scored.totalPoints,
        p_reason: 'competition_score',
        p_idempotency_key: `competition_score:${competitionId}:${entry.user_id}`,
        p_competition_id: competitionId,
        p_competition_score_id: scoreRow.id,
        p_metadata: { scoringVersion, entryId: entry.id },
        p_created_by: null,
      });
      if (walletErr) throw new Error(`Failed to apply points ledger entry: ${walletErr.message}`);

      result.scoredEntries++;
    } catch (err) {
      const msg = errMsg(err);
      if (msg.includes('not a locked snapshot') || msg.includes('different competition') || msg.includes('does not belong to the entry user') || msg.includes('Squad not found')) {
        result.excludedEntries++;
        result.exclusions.push({ entryId: entry.id, reason: msg });
      } else {
        result.failures.push({ entryId: entry.id, reason: msg });
      }
    }
  }

  // Deterministic ranking: same score => same rank (competition ranking), ordered by score desc then scored_at asc.
  const { data: scores, error: scoresErr } = await supabase
    .from('competition_scores' as any)
    .select('id,total_score,scored_at,user_id')
    .eq('competition_id', competitionId)
    .order('total_score', { ascending: false })
    .order('scored_at', { ascending: true })
    .returns<Array<{ id: string; total_score: number | string; scored_at: string; user_id: string }>>();
  if (scoresErr) throw new Error(`Failed to load scores for ranking: ${scoresErr.message}`);

  let rank = 0;
  let lastScore: number | null = null;
  let seen = 0;
  for (const row of scores ?? []) {
    seen += 1;
    const scoreNum = typeof row.total_score === 'number' ? row.total_score : Number(row.total_score);
    if (lastScore === null || scoreNum !== lastScore) {
      rank = seen; // competition ranking (1,2,2,4 style) is deterministic; ties share rank
      lastScore = scoreNum;
    }
    const { error: rankErr } = await supabase.from('competition_scores' as any).update({ rank }).eq('id', row.id);
    if (rankErr) throw new Error(`Failed to persist rank for score ${row.id}: ${rankErr.message}`);

    // Mirror the finalized result onto the entry row (public leaderboard/RLS reads final_rank).
    const { error: entryErr } = await supabase
      .from('entries')
      .update({ final_score: scoreNum, final_rank: rank })
      .eq('competition_id', competitionId)
      .eq('user_id', row.user_id);
    if (entryErr) throw new Error(`Failed to persist final result for entry of user ${row.user_id}: ${entryErr.message}`);
  }

  const affectedUserIds = (scores ?? []).map((row) => row.user_id);
  if (affectedUserIds.length > 0) {
    await refreshProfileCompetitionCounters(supabase, affectedUserIds);
  }

  return result;
}
