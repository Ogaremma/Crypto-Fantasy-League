'use server';

import { getSupabaseServerClient, getSupabaseServiceClient } from '@backend/supabase/server';
import { isSupabaseConfigured } from '@/lib/config';
import { getMarketAssetByProviderId, getCatalogueConfig, isStablecoin } from '@backend/market-data/catalogue';
import { FP_PRICING_VERSION } from '@/lib/fp-pricing';

export type EnsureCatalogueCoinResult = {
  ok: boolean;
  message: string;
  coin?: {
    id: string;
    symbol: string;
    name: string;
    category: 'L1' | 'L2' | 'DeFi' | 'Gaming' | 'RWA';
    coingeckoId: string;
    fpPrice: number;
    iconUrl?: string;
    isActive: boolean;
    isTest: boolean;
  };
};

// Temporary category mapping for imported catalogue assets until a product-defined taxonomy exists.
// This keeps existing DB schema compatible without hardcoding FP prices.
function mapCategory(symbol: string, providerAssetId: string): 'L1' | 'L2' | 'DeFi' | 'Gaming' | 'RWA' {
  const s = symbol.toUpperCase();
  const id = providerAssetId.toLowerCase();
  const l2 = new Set(['ARB','OP','MATIC','POL','STRK','ZK','IMX','MNT','METIS']);
  const defi = new Set(['UNI','AAVE','LINK','MKR','SNX','CRV','COMP','LDO','PENDLE','RUNE','JUP']);
  const gaming = new Set(['SAND','AXS','IMX','BEAM','GALA','APE','RON','PRIME']);
  const rwa = new Set(['ONDO','CFG','MPL','POLYX','GFI']);
  if (l2.has(s) || id.includes('arbitrum') || id.includes('optimism')) return 'L2';
  if (defi.has(s)) return 'DeFi';
  if (gaming.has(s)) return 'Gaming';
  if (rwa.has(s)) return 'RWA';
  return 'L1';
}

export async function ensureCatalogueCoinAction(providerAssetId: string): Promise<EnsureCatalogueCoinResult> {
  if (!isSupabaseConfigured()) return { ok: false, message: 'Supabase is not configured.' };
  const supabase = await getSupabaseServerClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) return { ok: false, message: 'Authentication required.' };

  try {
    const asset = await getMarketAssetByProviderId(providerAssetId);
    if (!asset) return { ok: false, message: 'Asset not found from market-data provider.' };
    if (isStablecoin(asset)) return { ok: false, message: 'Stablecoins are excluded from the fantasy catalogue.' };
    
    // Safety: reject even if isStablecoin didn't catch it but provider eligibility did
    if (!asset.eligibility.eligible || asset.fpPrice === null) {
      return { ok: false, message: asset.eligibility.reason || 'Asset is not eligible for squad selection.' };
    }

    const service = getSupabaseServiceClient();
    const category = mapCategory(asset.symbol, asset.providerAssetId);
    const now = new Date().toISOString();
    const config = getCatalogueConfig();

    const { data, error } = await service
      .from('coins')
      .upsert({
        symbol: asset.symbol.toUpperCase(),
        name: asset.name,
        category,
        coingecko_id: asset.providerAssetId,
        fp_price: asset.fpPrice,
        icon_url: asset.imageUrl ?? null,
        is_active: true,
        is_test: false,
        price_provider: 'coingecko',
        price_provider_id: asset.providerAssetId,
        market_cap_usd: asset.marketCapUsd,
        volume_24h_usd: asset.volume24hUsd,
        price_change_24h_pct: asset.change24hPct,
        market_data_observed_at: asset.observedAt,
        market_data_fetched_at: now,
        fp_pricing_version: FP_PRICING_VERSION,
        fp_priced_at: now,
        eligibility_status: 'eligible',
        eligibility_reason: null,
      } as any, { onConflict: 'coingecko_id' })
      .select('id,symbol,name,category,coingecko_id,fp_price,icon_url,is_active,is_test')
      .single();

    if (error || !data) return { ok: false, message: error?.message || 'Failed to persist catalogue asset.' };

    // Append pricing history (best effort, service role)
    await service.from('coin_fp_price_history' as any).insert({
      coin_id: (data as any).id,
      provider: 'coingecko',
      provider_asset_id: asset.providerAssetId,
      market_cap_usd: asset.marketCapUsd,
      volume_24h_usd: asset.volume24hUsd,
      price_usd: asset.currentPriceUsd,
      fp_price: asset.fpPrice,
      fp_pricing_version: FP_PRICING_VERSION,
      pricing_config: config.pricing as any,
      observed_at: asset.observedAt,
      fetched_at: now,
    } as any);

    const row = data as any;
    return {
      ok: true,
      message: 'Asset added to catalogue.',
      coin: {
        id: row.id,
        symbol: row.symbol,
        name: row.name,
        category: row.category,
        coingeckoId: row.coingecko_id,
        fpPrice: row.fp_price,
        iconUrl: row.icon_url ?? undefined,
        isActive: row.is_active === true,
        isTest: row.is_test === true,
      },
    };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Failed to import asset.' };
  }
}
