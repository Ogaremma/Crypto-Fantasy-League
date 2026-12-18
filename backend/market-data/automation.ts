import 'server-only';

import { getSupabaseServiceClient } from '@backend/supabase/server';
import { captureCompetitionSnapshots } from './snapshots';
import { syncTierBoardToCoins } from './tier-sync';
import { scoreCompetitionById } from '@backend/scoring/service';

type Competition = {
  id: string;
  status: string;
  registration_closes_at: string;
  competition_starts_at: string;
  competition_ends_at: string;
  fp_prices_locked_at: string | null;
};

type JobResult = { job: string; competitionId?: string; status: 'succeeded'|'skipped'|'failed'; details?: Record<string, unknown>; error?: string };

function nowIso() { return new Date().toISOString(); }

async function recordJobStart(supabase: any, jobName: string, jobKey: string, competitionId?: string) {
  // Atomic DB claim (prevents concurrent worker double-execution).
  const { data, error } = await (supabase.rpc as any)('claim_market_job', {
    p_job_name: jobName,
    p_job_key: jobKey,
    p_competition_id: competitionId ?? null,
    p_stale_after_seconds: 900,
  });
  if (error) return { id: null as string | null, error, skipped: false };
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return { id: null as string | null, error: new Error('claim_market_job returned no row'), skipped: false };
  if (!row.claimed) {
    return { id: row.job_id as string, error: null, skipped: true, status: row.job_status as string };
  }
  return { id: row.job_id as string, error: null, skipped: false, status: row.job_status as string };
}

async function finishJob(supabase: any, id: string | null, status: 'succeeded'|'failed'|'skipped', details: Record<string, unknown>, errorMessage?: string) {
  if (!id) return;
  const { error } = await supabase.from('market_job_runs' as any).update({
    status,
    details,
    error_message: errorMessage ?? null,
    finished_at: nowIso(),
    updated_at: nowIso(),
  }).eq('id', id);
  if (error) throw new Error(`Unable to record market job result: ${error.message}`);
}

async function getCompetitionCoinIds(supabase: any, competitionId: string): Promise<string[]> {
  // A pending on-time entry may reach finality after the opening snapshot.
  // Capture its locked coins now. The scorer waits for receipt reconciliation.
  const { data: entries, error, count } = await supabase.from('entries').select('squad_id', { count: 'exact' })
    .eq('competition_id', competitionId).in('status', ['pending','confirmed']);
  if (error) throw error;
  if (!entries || entries.length !== count) throw new Error('Incomplete snapshot entry list');
  const squadIds = [...new Set(((entries ?? []) as any[]).map((e) => e.squad_id).filter(Boolean))];
  let coinIds: string[] = [];
  if (squadIds.length > 0) {
    const { data: squadCoins, error: coinError, count: coinCount } = await supabase.from('squad_coins').select('coin_id', { count: 'exact' }).in('squad_id', squadIds);
    if (coinError) throw coinError;
    if (!squadCoins || coinCount !== squadCoins.length || coinCount !== squadIds.length * 5) throw new Error('Incomplete five-tier snapshot coverage');
    coinIds = [...new Set(((squadCoins ?? []) as any[]).map((r) => r.coin_id).filter(Boolean))];
  }
  return coinIds;
}

async function getCompetitionCoinProviderIds(supabase: any, competitionId: string): Promise<string[]> {
  const coinIds = await getCompetitionCoinIds(supabase, competitionId);
  if (coinIds.length === 0) return [];
  const { data: coins, error } = await supabase.from('coins').select('coingecko_id,price_provider_id').in('id', coinIds);
  if (error || !coins || coins.length !== coinIds.length || coins.some((c: any) => !c.price_provider_id && !c.coingecko_id)) {
    throw new Error('Missing coin provider mapping');
  }
  return [...new Set(((coins ?? []) as any[]).map((c) => c.price_provider_id || c.coingecko_id).filter(Boolean))] as string[];
}

async function hasValidSnapshotsForCompetition(supabase: any, competitionId: string, snapshotType: 'opening'|'closing', requiredCoinIds: string[]): Promise<boolean> {
  if (requiredCoinIds.length === 0) return false;
  const { data } = await supabase.from('price_snapshots')
    .select('coin_id')
    .eq('competition_id', competitionId)
    .eq('snapshot_type', snapshotType)
    .eq('is_fresh', true)
    .eq('is_valid', true);
  const got = new Set(((data ?? []) as any[]).map((r) => r.coin_id));
  return requiredCoinIds.every((id) => got.has(id));
}

export async function refreshDbCoinsFromMarketData(
  supabase: any,
  results: JobResult[]
): Promise<void> {
  const bucket = Math.floor(Date.now() / (15 * 60_000));
  const jobName = 'refresh_coin_fp_prices';
  const jobKey = `${jobName}:${bucket}`;
  const startRow = await recordJobStart(supabase, jobName, jobKey);
  if (startRow.error) {
    results.push({ job: jobName, status: 'failed', error: startRow.error.message });
    return;
  }
  if (startRow.skipped) {
    results.push({ job: jobName, status: 'skipped', details: { reason: `already_${(startRow as any).status || 'recorded'}` } });
    return;
  }

  try {
    // Sync the live top-100 five-tier board (tiers, game ranks, and tier_rank_v1 salaries 75–125).
    const sync = await syncTierBoardToCoins({ force: true });
    if (!sync.ok) {
      const msg = sync.error || `Tier sync completed with ${sync.failures.length} failure(s)`;
      await finishJob(supabase, startRow.id, 'failed', sync as unknown as Record<string, unknown>, msg);
      results.push({ job: jobName, status: 'failed', details: sync as unknown as Record<string, unknown>, error: msg });
      return;
    }

    await finishJob(supabase, startRow.id, 'succeeded', {
      upserted: sync.upserted,
      untiered: sync.untiered,
      fetchedAt: sync.fetchedAt,
    });
    results.push({
      job: jobName,
      status: 'succeeded',
      details: { upserted: sync.upserted, untiered: sync.untiered, fetchedAt: sync.fetchedAt },
    });
  } catch (e: any) {
    await finishJob(supabase, startRow.id, 'failed', {}, e?.message || String(e));
    results.push({ job: jobName, status: 'failed', error: e?.message || String(e) });
  }
}

export async function runMarketAutomation(): Promise<{ ok: boolean; ranAt: string; results: JobResult[] }> {
  const supabase = getSupabaseServiceClient();
  const results: JobResult[] = [];
  const now = Date.now();

  await refreshDbCoinsFromMarketData(supabase, results);

  const { data: competitions, error } = await supabase
    .from('competitions')
    .select('id,status,registration_closes_at,competition_starts_at,competition_ends_at,fp_prices_locked_at' as any)
    .in('status', ['upcoming','registration_open','registration_closed','in_progress','completed','settled'])
    .limit(200);
  if (error) throw new Error(`Failed to load competitions: ${error.message}`);

  for (const comp of (competitions ?? []) as unknown as Competition[]) {
    const regClose = Date.parse(comp.registration_closes_at);
    const start = Date.parse(comp.competition_starts_at);
    const end = Date.parse(comp.competition_ends_at);

    // 1) Lock FP prices when registration closes.
    if (Number.isFinite(regClose) && now >= regClose && !comp.fp_prices_locked_at) {
      const jobName = 'lock_competition_fp_prices';
      const jobKey = `${jobName}:${comp.id}`;
      const startRow = await recordJobStart(supabase, jobName, jobKey, comp.id);
      if (startRow.error) {
        results.push({ job: jobName, competitionId: comp.id, status: 'failed', error: startRow.error.message });
      } else if (startRow.skipped) {
        results.push({ job: jobName, competitionId: comp.id, status: 'skipped', details: { reason: `already_${(startRow as any).status || 'recorded'}` } });
      } else {
        try {
          const { data: locked, error: lockErr } = await supabase.rpc('lock_competition_coin_prices' as any, { p_competition_id: comp.id } as any);
          if (lockErr) throw lockErr;
          await finishJob(supabase, startRow.id, 'succeeded', { lockedRows: locked ?? 0 });
          results.push({ job: jobName, competitionId: comp.id, status: 'succeeded', details: { lockedRows: locked ?? 0 } });
        } catch (e: any) {
          await finishJob(supabase, startRow.id, 'failed', {}, e?.message || String(e));
          results.push({ job: jobName, competitionId: comp.id, status: 'failed', error: e?.message || String(e) });
        }
      }
    }

    // 2) Opening snapshots when competition starts.
    if (Number.isFinite(start) && now >= start) {
      await maybeCapture(supabase, comp, 'opening', comp.competition_starts_at, comp.competition_ends_at, results);
    }

    // 3) Closing snapshots when competition ends.
    if (Number.isFinite(end) && now >= end) {
      await maybeCapture(supabase, comp, 'closing', comp.competition_starts_at, comp.competition_ends_at, results);

      results.push(await runScheduledScoring(supabase, comp.id));
    }
  }

  return { ok: !results.some(r => r.status === 'failed'), ranAt: nowIso(), results };
}

export async function runScheduledScoring(supabase: ReturnType<typeof getSupabaseServiceClient>, competitionId: string): Promise<JobResult> {
  const job = 'score_competition';
  const claim = await recordJobStart(supabase, job, `${job}:${competitionId}`, competitionId);
  if (claim.error) return { job, competitionId, status: 'failed', error: claim.error.message };
  if (claim.skipped) return { job, competitionId, status: 'skipped', details: { reason: `already_${claim.status}` } };
  try {
    const coinIds = await getCompetitionCoinIds(supabase, competitionId);
    const [opening, closing] = await Promise.all([
      hasValidSnapshotsForCompetition(supabase, competitionId, 'opening', coinIds),
      hasValidSnapshotsForCompetition(supabase, competitionId, 'closing', coinIds),
    ]);
    if (!opening || !closing) throw new Error('Required opening/closing snapshots missing or invalid');
    const score = await scoreCompetitionById(competitionId);
    const details = { ...score };
    const error = score.failures.length ? `Scoring failed for ${score.failures.length} entries` : undefined;
    const status = error ? 'failed' : 'succeeded';
    await finishJob(supabase, claim.id, status, details, error);
    return { job, competitionId, status, details, error };
  } catch (cause) {
    const error = cause instanceof Error ? cause.message : 'Scheduled scoring failed';
    await finishJob(supabase, claim.id, 'failed', {}, error);
    return { job, competitionId, status: 'failed', error };
  }
}

async function maybeCapture(supabase: any, comp: Competition, snapshotType: 'opening'|'closing', windowStart: string, windowEnd: string, results: JobResult[]) {
  const jobName = `capture_${snapshotType}_snapshots`;
  const jobKey = `${jobName}:${comp.id}`;
  const startRow = await recordJobStart(supabase, jobName, jobKey, comp.id);
  if (startRow.error) {
    results.push({ job: jobName, competitionId: comp.id, status: 'failed', error: startRow.error.message });
    return;
  }
  if (startRow.skipped) {
    results.push({ job: jobName, competitionId: comp.id, status: 'skipped', details: { reason: `already_${(startRow as any).status || 'recorded'}` } });
    return;
  }
  try {
    const providerAssetIds = await getCompetitionCoinProviderIds(supabase, comp.id);
    if (providerAssetIds.length === 0) {
      await finishJob(supabase, startRow.id, 'failed', { reason: 'no_provider_asset_ids' }, 'No competition coin provider IDs found');
      results.push({ job: jobName, competitionId: comp.id, status: 'failed', error: 'No competition coin provider IDs found' });
      return;
    }
    const snap = await captureCompetitionSnapshots({
      competitionId: comp.id,
      snapshotType,
      providerAssetIds,
      windowStart,
      windowEnd,
      maxSkewMinutes: Number(process.env.SNAPSHOT_MAX_SKEW_MINUTES ?? 30),
    });
    const hasFailures = snap.failures.length > 0;
    await finishJob(supabase, startRow.id, hasFailures ? 'failed' : 'succeeded', snap as any, hasFailures ? 'Some snapshots failed' : undefined);
    results.push({ job: jobName, competitionId: comp.id, status: hasFailures ? 'failed' : 'succeeded', details: snap as any, error: hasFailures ? 'Some snapshots failed' : undefined });
  } catch (e: any) {
    await finishJob(supabase, startRow.id, 'failed', {}, e?.message || String(e));
    results.push({ job: jobName, competitionId: comp.id, status: 'failed', error: e?.message || String(e) });
  }
}
