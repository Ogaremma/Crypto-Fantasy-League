import 'server-only';

import { getSupabaseServiceClient } from '@backend/supabase/server';
import { captureCompetitionSnapshots } from './snapshots';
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
  await supabase.from('market_job_runs' as any).update({
    status,
    details,
    error_message: errorMessage ?? null,
    finished_at: nowIso(),
    updated_at: nowIso(),
  }).eq('id', id);
}

async function getCompetitionCoinProviderIds(supabase: any, competitionId: string): Promise<string[]> {
  // Distinct coins from confirmed/pending entries' squad coins; fallback to active coins.
  const { data: entries } = await supabase.from('entries').select('squad_id').eq('competition_id', competitionId).in('status', ['confirmed','pending']);
  const squadIds = [...new Set(((entries ?? []) as any[]).map((e) => e.squad_id).filter(Boolean))];
  let coinIds: string[] = [];
  if (squadIds.length > 0) {
    const { data: squadCoins } = await supabase.from('squad_coins').select('coin_id').in('squad_id', squadIds);
    coinIds = [...new Set(((squadCoins ?? []) as any[]).map((r) => r.coin_id).filter(Boolean))];
  }
  if (coinIds.length === 0) {
    const { data: coins } = await supabase.from('coins').select('id').eq('is_active', true);
    coinIds = ((coins ?? []) as any[]).map((c) => c.id);
  }
  if (coinIds.length === 0) return [];
  const { data: coins } = await supabase.from('coins').select('coingecko_id,price_provider_id').in('id', coinIds);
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

export async function runMarketAutomation(): Promise<{ ok: boolean; ranAt: string; results: JobResult[] }> {
  const supabase = getSupabaseServiceClient();
  const results: JobResult[] = [];
  const now = Date.now();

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

      // 4) Score only after valid closing snapshots exist.
      const jobName = 'score_competition';
      const jobKey = `${jobName}:${comp.id}`;
      const startRow = await recordJobStart(supabase, jobName, jobKey, comp.id);
      if (startRow.error) {
        results.push({ job: jobName, competitionId: comp.id, status: 'failed', error: startRow.error.message });
      } else if (startRow.skipped) {
        results.push({ job: jobName, competitionId: comp.id, status: 'skipped', details: { reason: `already_${(startRow as any).status || 'recorded'}` } });
      } else {
        try {
          const providerIds = await getCompetitionCoinProviderIds(supabase, comp.id);
          // Map to coin IDs for validation
          const { data: coins } = await supabase.from('coins').select('id,coingecko_id,price_provider_id').in('coingecko_id', providerIds.length ? providerIds : ['__none__']);
          const coinIds = ((coins ?? []) as any[]).map((c) => c.id);
          const closingOk = await hasValidSnapshotsForCompetition(supabase, comp.id, 'closing', coinIds);
          const openingOk = await hasValidSnapshotsForCompetition(supabase, comp.id, 'opening', coinIds);
          if (!openingOk || !closingOk) {
            await finishJob(supabase, startRow.id, 'failed', { openingOk, closingOk, requiredCoins: coinIds.length }, 'Required opening/closing snapshots missing or invalid');
            results.push({ job: jobName, competitionId: comp.id, status: 'failed', error: 'Required opening/closing snapshots missing or invalid' });
          } else {
            const scoreResult = await scoreCompetitionById(comp.id);
            if (scoreResult.failures.length > 0) {
              // Surface per-entry scoring failures so the job is retried/inspected instead of silently "succeeding".
              const message = `Scoring completed with ${scoreResult.failures.length} failed entr${scoreResult.failures.length === 1 ? 'y' : 'ies'}`;
              await finishJob(supabase, startRow.id, 'failed', scoreResult as any, message);
              results.push({ job: jobName, competitionId: comp.id, status: 'failed', details: scoreResult as any, error: message });
            } else {
              await finishJob(supabase, startRow.id, 'succeeded', scoreResult as any);
              results.push({ job: jobName, competitionId: comp.id, status: 'succeeded', details: scoreResult as any });
            }
          }
        } catch (e: any) {
          await finishJob(supabase, startRow.id, 'failed', {}, e?.message || String(e));
          results.push({ job: jobName, competitionId: comp.id, status: 'failed', error: e?.message || String(e) });
        }
      }
    }
  }

  return { ok: true, ranAt: nowIso(), results };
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
