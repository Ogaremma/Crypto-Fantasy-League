import 'server-only';

import { getSupabaseServiceClient } from '@backend/supabase/server';
import { getTierBoard, type TierBoard } from './catalogue';
import { mapCategory } from './categories';

export type TierSyncResult = {
  ok: boolean;
  skipped?: boolean;
  schemaMissing?: boolean;
  fetchedAt?: string;
  upserted: number;
  untiered: number;
  failures: Array<{ providerAssetId: string; error: string }>;
  error?: string;
};

// Board snapshot most recently written to the database by this server process.
let lastSyncedFetchedAt: string | null = null;
// Short cooldown when target DB is missing the five-tier schema so SSR doesn't stall on doomed writes.
let schemaMissingUntilMs = 0;
// Coalesce concurrent sync calls into one in-flight operation.
let inFlightSync: Promise<TierSyncResult> | null = null;

const DB_FRESHNESS_WINDOW_MS = 5 * 60_000;
const SCHEMA_MISSING_COOLDOWN_MS = 60_000;
const FALLBACK_CONCURRENCY = 10;

export function resetTierSyncMemo(): void {
  lastSyncedFetchedAt = null;
  schemaMissingUntilMs = 0;
  inFlightSync = null;
}

export function isMissingTierSchemaError(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false;
  const code = String(error.code ?? '').toUpperCase();
  const msg = String(error.message ?? '').toLowerCase();
  if (code === '42703' || code === 'PGRST204') {
    if (msg.includes('tier') || msg.includes('game_rank') || msg.includes('tier_assigned_at')) return true;
  }
  return (
    /column\s+["']?(?:coins\.)?(?:tier|game_rank|tier_assigned_at)["']?\s+does not exist/i.test(msg) ||
    /could not find the ['"]?(?:tier|game_rank|tier_assigned_at)['"]? column/i.test(msg)
  );
}

function isNonRetryableDbError(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false;
  if (isMissingTierSchemaError(error)) return true;
  const code = String(error.code ?? '').toUpperCase();
  return code === '42501' || code === '42P01' || code === 'PGRST205' || code === '28P01';
}

async function runTierSync(opts: { force?: boolean; board?: TierBoard }): Promise<TierSyncResult> {
  const nowMs = Date.now();
  if (!opts.force && nowMs < schemaMissingUntilMs) {
    return {
      ok: false,
      schemaMissing: true,
      upserted: 0,
      untiered: 0,
      failures: [],
      error:
        'Database schema is missing five-tier columns (coins.tier / coins.game_rank). Apply migration 20261211000000_five_tier_team_structure.sql.',
    };
  }

  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    return {
      ok: false,
      upserted: 0,
      untiered: 0,
      failures: [],
      error: 'Live tier sync requires SUPABASE_SERVICE_ROLE_KEY on the server; showing existing catalogue records.',
    };
  }

  const service = getSupabaseServiceClient();

  // Cross-instance freshness check (avoids calling CoinGecko + writing 100 rows on every cold serverless invocation).
  if (!opts.force && !opts.board) {
    const { data: latestRow, error: freshErr } = await service
      .from('coins')
      .select('tier_assigned_at' as any)
      .not('tier', 'is', null)
      .eq('is_test', false)
      .order('tier_assigned_at' as any, { ascending: false })
      .limit(1)
      .maybeSingle<{ tier_assigned_at?: string | null }>();

    if (freshErr && isMissingTierSchemaError(freshErr)) {
      schemaMissingUntilMs = Date.now() + SCHEMA_MISSING_COOLDOWN_MS;
      return {
        ok: false,
        schemaMissing: true,
        upserted: 0,
        untiered: 0,
        failures: [],
        error:
          'Database schema is missing five-tier columns (coins.tier / coins.game_rank). Apply migration 20261211000000_five_tier_team_structure.sql.',
      };
    }

    const latestAssignedMs = latestRow?.tier_assigned_at ? Date.parse(latestRow.tier_assigned_at) : NaN;
    if (Number.isFinite(latestAssignedMs) && nowMs - latestAssignedMs < DB_FRESHNESS_WINDOW_MS) {
      return {
        ok: true,
        skipped: true,
        fetchedAt: latestRow?.tier_assigned_at ?? undefined,
        upserted: 0,
        untiered: 0,
        failures: [],
      };
    }
  }

  const board = opts.board ?? (await getTierBoard());
  if (!opts.force && board.fetchedAt === lastSyncedFetchedAt) {
    return { ok: true, skipped: true, fetchedAt: board.fetchedAt, upserted: 0, untiered: 0, failures: [] };
  }
  if (board.entries.length === 0) {
    return { ok: false, upserted: 0, untiered: 0, failures: [], error: 'Tier board is empty; coins were left unchanged.' };
  }
  if (board.isStale || board.entries.length !== 100) {
    return { ok: false, upserted: 0, untiered: 0, failures: [], error: 'Tier board is stale or incomplete; existing rankings were left unchanged.' };
  }

  const now = new Date().toISOString();
  const providerIds = board.entries.map((e) => e.asset.providerAssetId);

  const { data: existingRows, error: existingErr } = await service
    .from('coins')
    .select('id,coingecko_id,fp_price,tier' as any)
    .in('coingecko_id', providerIds);

  if (existingErr && isMissingTierSchemaError(existingErr)) {
    schemaMissingUntilMs = Date.now() + SCHEMA_MISSING_COOLDOWN_MS;
    return {
      ok: false,
      schemaMissing: true,
      fetchedAt: board.fetchedAt,
      upserted: 0,
      untiered: 0,
      failures: [],
      error:
        'Database schema is missing five-tier columns (coins.tier / coins.game_rank). Apply migration 20261211000000_five_tier_team_structure.sql.',
    };
  }

  const existing = new Map(
    ((existingRows ?? []) as unknown as Array<{ id: string; coingecko_id: string; fp_price: number | null; tier: number | null }>).map((r) => [r.coingecko_id, r])
  );

  const rows = board.entries.map((e) => ({
    symbol: e.asset.symbol.toUpperCase(),
    name: e.asset.name,
    category: mapCategory(e.asset.symbol, e.asset.providerAssetId),
    coingecko_id: e.asset.providerAssetId,
    fp_price: e.salary,
    tier: e.tier,
    game_rank: e.gameRank,
    tier_assigned_at: now,
    icon_url: e.asset.imageUrl ?? null,
    is_active: true,
    is_test: false,
    price_provider: 'coingecko',
    price_provider_id: e.asset.providerAssetId,
    market_cap_usd: e.asset.marketCapUsd,
    volume_24h_usd: e.asset.volume24hUsd,
    price_change_24h_pct: e.asset.change24hPct,
    market_data_observed_at: e.asset.observedAt,
    market_data_fetched_at: now,
    fp_pricing_version: board.salaryVersion,
    fp_priced_at: now,
    eligibility_status: 'eligible',
    eligibility_reason: null,
  }));

  const failures: TierSyncResult['failures'] = [];
  let upserted = 0;
  const { error: bulkError } = await service.from('coins').upsert(rows as any, { onConflict: 'coingecko_id' });
  if (!bulkError) {
    upserted = rows.length;
  } else if (isNonRetryableDbError(bulkError)) {
    if (isMissingTierSchemaError(bulkError)) {
      schemaMissingUntilMs = Date.now() + SCHEMA_MISSING_COOLDOWN_MS;
    }
    return {
      ok: false,
      schemaMissing: isMissingTierSchemaError(bulkError),
      fetchedAt: board.fetchedAt,
      upserted: 0,
      untiered: 0,
      failures: [{ providerAssetId: '*', error: bulkError.message }],
      error: isMissingTierSchemaError(bulkError)
        ? 'Database schema is missing five-tier columns (coins.tier / coins.game_rank). Apply migration 20261211000000_five_tier_team_structure.sql.'
        : `Tier sync failed: ${bulkError.message}`,
    };
  } else if (bulkError.code === '23505') {
    // Row-level conflict (e.g., legacy (symbol, category) unique clash): isolate in bounded parallel batches.
    for (let i = 0; i < rows.length; i += FALLBACK_CONCURRENCY) {
      const batch = rows.slice(i, i + FALLBACK_CONCURRENCY);
      const batchResults = await Promise.all(
        batch.map(async (row) => {
          const { error } = await service.from('coins').upsert(row as any, { onConflict: 'coingecko_id' });
          return { coingecko_id: row.coingecko_id, error };
        })
      );
      for (const res of batchResults) {
        if (res.error) failures.push({ providerAssetId: res.coingecko_id, error: res.error.message });
        else upserted += 1;
      }
    }
  } else {
    return { ok: false, fetchedAt: board.fetchedAt, upserted: 0, untiered: 0, failures: [{ providerAssetId: '*', error: bulkError.message }], error: `Tier sync failed: ${bulkError.message}` };
  }

  // Never remove existing rankings following a partially failed replacement.
  if (failures.length > 0) {
    return { ok: false, fetchedAt: board.fetchedAt, upserted, untiered: 0, failures, error: 'Tier replacement was incomplete; old tiers were not cleared.' };
  }

  // Coins no longer in the top 100 eligible keep their row but lose their tier.
  const quotedIds = providerIds.map((id) => `"${id.replace(/"/g, '')}"`).join(',');
  const { data: dropped, error: dropError } = await service
    .from('coins')
    .update({ tier: null, game_rank: null, tier_assigned_at: now } as any)
    .not('tier', 'is', null)
    .eq('is_test', false)
    .not('coingecko_id', 'in', `(${quotedIds})`)
    .select('id');
  if (dropError) failures.push({ providerAssetId: '*', error: `Failed to clear old tiers: ${dropError.message}` });

  // Price history only for coins whose salary or tier changed.
  const { data: synced } = await service.from('coins').select('id,coingecko_id' as any).in('coingecko_id', providerIds);
  const idByProvider = new Map(((synced ?? []) as unknown as Array<{ id: string; coingecko_id: string }>).map((r) => [r.coingecko_id, r.id]));
  const history = board.entries
    .filter((e) => {
      const prev = existing.get(e.asset.providerAssetId);
      return !prev || prev.fp_price !== e.salary || prev.tier !== e.tier;
    })
    .map((e) => ({
      coin_id: idByProvider.get(e.asset.providerAssetId),
      provider: 'coingecko',
      provider_asset_id: e.asset.providerAssetId,
      market_cap_usd: e.asset.marketCapUsd,
      volume_24h_usd: e.asset.volume24hUsd,
      price_usd: e.asset.currentPriceUsd,
      fp_price: e.salary,
      fp_pricing_version: board.salaryVersion,
      pricing_config: { tier: e.tier, gameRank: e.gameRank } as any,
      observed_at: e.asset.observedAt,
      fetched_at: now,
    }))
    .filter((h) => !!h.coin_id);
  if (history.length > 0) {
    await service.from('coin_fp_price_history' as any).insert(history as any); // best effort
  }

  if (failures.length === 0) lastSyncedFetchedAt = board.fetchedAt;
  return {
    ok: failures.length === 0,
    fetchedAt: board.fetchedAt,
    upserted,
    untiered: ((dropped ?? []) as unknown[]).length,
    failures,
  };
}

/**
 * Writes the current tier board into `coins`: every top-100 eligible coin gets
 * its tier, game rank and salary, and coins that dropped out of the top 100
 * lose their tier so they can no longer be picked. Coalesces concurrent calls,
 * skips writes when the DB was already synced within 5 minutes, and fails fast
 * without sequential loops if the five-tier schema migration is missing.
 */
export async function syncTierBoardToCoins(opts: { force?: boolean; board?: TierBoard } = {}): Promise<TierSyncResult> {
  if (opts.force || opts.board) {
    return runTierSync(opts);
  }
  if (!inFlightSync) {
    inFlightSync = runTierSync(opts).finally(() => {
      inFlightSync = null;
    });
  }
  return inFlightSync;
}
