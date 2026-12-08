import 'server-only';

import { getSupabaseServiceClient } from '@backend/supabase/server';
import { ensureTimestampAfter } from '@/lib/scoring';
import { getMarketDataProvider } from './providers/coingecko';

export type SnapshotType = 'opening' | 'closing';

export type CaptureCompetitionSnapshotsInput = {
  competitionId: string;
  snapshotType: SnapshotType;
  providerAssetIds: string[]; // stable provider IDs (CoinGecko ids) for coins in competition
  windowStart: string; // ISO
  windowEnd: string; // ISO
  maxSkewMinutes?: number;
};

export type CaptureCompetitionSnapshotsResult = {
  competitionId: string;
  snapshotType: SnapshotType;
  inserted: number;
  skippedExisting: number;
  failures: Array<{ assetId: string; reason: string }>;
};

function minutes(n: number) { return n * 60 * 1000; }

export async function captureCompetitionSnapshots(input: CaptureCompetitionSnapshotsInput): Promise<CaptureCompetitionSnapshotsResult> {
  const supabase = getSupabaseServiceClient();
  const provider = getMarketDataProvider();
  const maxSkewMs = minutes(input.maxSkewMinutes ?? Number(process.env.SNAPSHOT_MAX_SKEW_MINUTES ?? 30));
  const windowStart = Date.parse(input.windowStart);
  const windowEnd = Date.parse(input.windowEnd);
  if (!Number.isFinite(windowStart) || !Number.isFinite(windowEnd) || windowEnd < windowStart) {
    throw new Error('Invalid snapshot window');
  }

  // Resolve provider asset IDs to coin IDs.
  const { data: coins, error: coinErr } = await supabase
    .from('coins')
    .select('id,coingecko_id,price_provider,price_provider_id')
    .in('coingecko_id', input.providerAssetIds);
  if (coinErr) throw new Error(`Failed to resolve coins: ${coinErr.message}`);

  const coinByProviderId = new Map<string, { id: string }>();
  for (const c of (coins ?? []) as any[]) {
    const providerId = c.price_provider_id || c.coingecko_id;
    if (providerId) coinByProviderId.set(providerId, { id: c.id });
  }

  const assets = await provider.getAssetsByIds(input.providerAssetIds);
  const result: CaptureCompetitionSnapshotsResult = { competitionId: input.competitionId, snapshotType: input.snapshotType, inserted: 0, skippedExisting: 0, failures: [] };

  // Closing snapshots must sort strictly after their opening counterparts.
  const openingTimestamps = new Map<string, number>();
  if (input.snapshotType === 'closing') {
    const { data: openings, error: openingErr } = await supabase
      .from('price_snapshots')
      .select('coin_id,timestamp')
      .eq('competition_id', input.competitionId)
      .eq('snapshot_type', 'opening');
    if (openingErr) throw new Error(`Failed to load opening snapshots: ${openingErr.message}`);
    for (const row of openings ?? []) openingTimestamps.set(row.coin_id, Date.parse(row.timestamp));
  }

  for (const assetId of input.providerAssetIds) {
    try {
      const coin = coinByProviderId.get(assetId);
      if (!coin) throw new Error(`No coin row mapped to provider asset ${assetId}`);
      const { data: existing } = await supabase
        .from('price_snapshots')
        .select('id')
        .eq('competition_id', input.competitionId)
        .eq('coin_id', coin.id)
        .eq('snapshot_type', input.snapshotType)
        .maybeSingle();
      if (existing?.id) { result.skippedExisting++; continue; }

      const asset = assets.find((a) => a.providerAssetId === assetId);
      if (!asset) throw new Error(`Provider did not return asset ${assetId}`);
      if (asset.currentPriceUsd === null || !Number.isFinite(asset.currentPriceUsd) || asset.currentPriceUsd <= 0) {
        throw new Error('Missing/invalid USD price');
      }
      if (asset.marketCapUsd !== null && (!Number.isFinite(asset.marketCapUsd) || asset.marketCapUsd <= 0)) {
        throw new Error('Invalid market cap');
      }
      const observedAtMs = Date.parse(asset.observedAt);
      const observedAt = Number.isFinite(observedAtMs) ? new Date(observedAtMs).toISOString() : new Date().toISOString();
      const observedMs = Date.parse(observedAt);
      // Validate snapshot is sufficiently close to intended boundary window.
      const closestBoundary = input.snapshotType === 'opening' ? windowStart : windowEnd;
      if (Math.abs(observedMs - closestBoundary) > maxSkewMs && (observedMs < windowStart - maxSkewMs || observedMs > windowEnd + maxSkewMs)) {
        throw new Error(`Snapshot observation time ${observedAt} outside allowed window`);
      }

      const openingMs = input.snapshotType === 'closing' ? openingTimestamps.get(coin.id) : undefined;
      const storedMs = input.snapshotType === 'closing' ? ensureTimestampAfter(observedMs, openingMs) : observedMs;
      const storedAt = new Date(storedMs).toISOString();
      const adjustedForOrdering = storedMs !== observedMs;

      const { error: insErr } = await supabase.from('price_snapshots').insert({
        coin_id: coin.id,
        price_usd: asset.currentPriceUsd,
        timestamp: storedAt,
        source: 'coingecko',
        provider_ref: asset.providerAssetId,
        competition_id: input.competitionId,
        snapshot_type: input.snapshotType,
        is_fresh: true,
        is_valid: true,
        metadata: {
          marketCapUsd: asset.marketCapUsd,
          volume24hUsd: asset.volume24hUsd,
          change24hPct: asset.change24hPct,
          collectedAt: new Date().toISOString(),
          provider: asset.provider,
          observedAt,
          timestampAdjustedForOrdering: adjustedForOrdering,
          windowStart: input.windowStart,
          windowEnd: input.windowEnd,
        },
      } as any);
      if (insErr) {
        // Unique index protects against duplicates/races.
        if ((insErr as any).code === '23505') { result.skippedExisting++; continue; }
        throw new Error(insErr.message);
      }
      result.inserted++;
    } catch (err) {
      result.failures.push({ assetId, reason: err instanceof Error ? err.message : 'Unknown snapshot error' });
    }
  }

  return result;
}
