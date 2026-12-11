import 'server-only';

import { getSupabaseServiceClient } from '@backend/supabase/server';
import { getTierBoard, type TierBoard } from './catalogue';
import { mapCategory } from './categories';

export type TierSyncResult = {
  ok: boolean;
  skipped?: boolean;
  fetchedAt?: string;
  upserted: number;
  untiered: number;
  failures: Array<{ providerAssetId: string; error: string }>;
  error?: string;
};

// Board snapshot most recently written to the database by this server process.
let lastSyncedFetchedAt: string | null = null;

export function resetTierSyncMemo(): void {
  lastSyncedFetchedAt = null;
}

/**
 * Writes the current tier board into `coins`: every top-100 eligible coin gets
 * its tier, game rank and salary, and coins that dropped out of the top 100
 * lose their tier so they can no longer be picked. Skips the write when this
 * board was already synced.
 */
export async function syncTierBoardToCoins(opts: { force?: boolean; board?: TierBoard } = {}): Promise<TierSyncResult> {
  const board = opts.board ?? (await getTierBoard());
  if (!opts.force && board.fetchedAt === lastSyncedFetchedAt) {
    return { ok: true, skipped: true, fetchedAt: board.fetchedAt, upserted: 0, untiered: 0, failures: [] };
  }
  if (board.entries.length === 0) {
    return { ok: false, upserted: 0, untiered: 0, failures: [], error: 'Tier board is empty; coins were left unchanged.' };
  }

  const service = getSupabaseServiceClient();
  const now = new Date().toISOString();
  const providerIds = board.entries.map((e) => e.asset.providerAssetId);

  const { data: existingRows } = await service
    .from('coins')
    .select('id,coingecko_id,fp_price,tier' as any)
    .in('coingecko_id', providerIds);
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
  } else {
    // One bad row (e.g. a symbol/category clash) should not block the rest.
    for (const row of rows) {
      const { error } = await service.from('coins').upsert(row as any, { onConflict: 'coingecko_id' });
      if (error) failures.push({ providerAssetId: row.coingecko_id, error: error.message });
      else upserted += 1;
    }
  }

  // Coins no longer in the top 100 eligible keep their row but lose their tier.
  const { data: dropped, error: dropError } = await service
    .from('coins')
    .update({ tier: null, game_rank: null, tier_assigned_at: now } as any)
    .not('tier', 'is', null)
    .eq('is_test', false)
    .not('coingecko_id', 'in', `(${providerIds.map((id) => `"${id.replace(/"/g, '')}"`).join(',')})`)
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
