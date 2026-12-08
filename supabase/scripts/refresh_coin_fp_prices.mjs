// Service-role script: fetch market data, compute FP prices, upsert coin market fields,
// append FP price history, and optionally lock competition FP prices.
// Usage (local): node --env-file=.env.local supabase/scripts/refresh_coin_fp_prices.mjs
// Optional: --lock-competition=<uuid>
// NEVER prints secrets. Do not run against hosted Supabase without explicit approval.

import { createClient } from '@supabase/supabase-js';

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
const provider = (process.env.MARKET_DATA_PROVIDER || 'coingecko').toLowerCase();
if (!url || !service) throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');

const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });

function num(v) { const n = Number(v); return Number.isFinite(n) ? n : null; }

function fpConfig() {
  return {
    version: 'mcap_log_v2',
    minFp: Math.max(1, Math.floor(num(process.env.FP_PRICING_MIN_FP) ?? 10)),
    maxFp: Math.min(700, Math.floor(num(process.env.FP_PRICING_MAX_FP) ?? 250)),
    minMarketCapUsd: num(process.env.FP_PRICING_MIN_MARKET_CAP_USD) ?? 10_000_000,
    maxMarketCapUsd: num(process.env.FP_PRICING_MAX_MARKET_CAP_USD) ?? 2_500_000_000_000,
  };
}

function calcFp(marketCapUsd, cfg) {
  if (!Number.isFinite(marketCapUsd) || marketCapUsd <= 0) return null;
  const logMc = Math.log10(marketCapUsd);
  const logMin = Math.log10(cfg.minMarketCapUsd);
  const logMax = Math.log10(cfg.maxMarketCapUsd);
  const ratio = Math.min(1, Math.max(0, (logMc - logMin) / (logMax - logMin)));
  return Math.min(cfg.maxFp, Math.max(cfg.minFp, Math.round(cfg.minFp + ratio * (cfg.maxFp - cfg.minFp))));
}

async function fetchCoinGeckoMarkets(ids) {
  const base = (process.env.COINGECKO_BASE_URL || 'https://api.coingecko.com/api/v3').replace(/\/$/, '');
  const key = process.env.COINGECKO_DEMO_API_KEY || process.env.COINGECKO_API_KEY;
  const header = process.env.COINGECKO_API_HEADER || 'x-cg-demo-api-key';
  const url = new URL(`${base}/coins/markets`);
  url.searchParams.set('vs_currency', 'usd');
  url.searchParams.set('ids', ids.join(','));
  url.searchParams.set('per_page', String(Math.min(250, ids.length)));
  url.searchParams.set('page', '1');
  url.searchParams.set('sparkline', 'false');
  url.searchParams.set('price_change_percentage', '24h');
  const headers = { accept: 'application/json' };
  if (key) { headers[header] = key; if (header === 'x-cg-demo-api-key') url.searchParams.set('x_cg_demo_api_key', key); }
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`CoinGecko failed (${res.status})`);
  return await res.json();
}

const { data: coins, error } = await admin.from('coins').select('id,symbol,name,coingecko_id,price_provider,price_provider_id,is_active,is_test');
if (error) throw error;
const active = (coins ?? []).filter((c) => c.coingecko_id);
const ids = active.map((c) => c.coingecko_id);
if (provider !== 'coingecko') throw new Error(`Unsupported provider ${provider}`);
const markets = await fetchCoinGeckoMarkets(ids);
const byId = new Map(markets.map((m) => [m.id, m]));
const cfg = fpConfig();
const now = new Date().toISOString();
let updated = 0;

for (const coin of active) {
  const m = byId.get(coin.coingecko_id);
  if (!m) {
    await admin.from('coins').update({ eligibility_status: 'ineligible', eligibility_reason: 'Provider did not return market data', market_data_fetched_at: now }).eq('id', coin.id);
    continue;
  }
  const marketCapUsd = num(m.market_cap);
  const volume24hUsd = num(m.total_volume);
  const priceUsd = num(m.current_price);
  const change24h = num(m.price_change_percentage_24h);
  const observedAt = m.last_updated ? new Date(m.last_updated).toISOString() : null;
  const fpPrice = calcFp(marketCapUsd, cfg);

  const eligible = fpPrice !== null && priceUsd !== null && priceUsd > 0 && marketCapUsd !== null && marketCapUsd >= (num(process.env.CATALOGUE_MIN_MARKET_CAP_USD) ?? 10_000_000) && (volume24hUsd ?? 0) >= (num(process.env.CATALOGUE_MIN_VOLUME_24H_USD) ?? 100_000);
  const reason = eligible ? null : 'Missing/insufficient market data for eligibility thresholds';

  await admin.from('coins').update({
    market_cap_usd: marketCapUsd,
    volume_24h_usd: volume24hUsd,
    price_change_24h_pct: change24h,
    market_data_observed_at: observedAt,
    market_data_fetched_at: now,
    fp_price: eligible ? fpPrice : coin.fp_price, // do not invent; keep prior if now ineligible
    fp_pricing_version: cfg.version,
    fp_priced_at: eligible ? now : null,
    eligibility_status: eligible ? 'eligible' : 'ineligible',
    eligibility_reason: reason,
    is_active: eligible ? coin.is_active : false,
  }).eq('id', coin.id);

  if (eligible && fpPrice !== null && marketCapUsd !== null) {
    await admin.from('coin_fp_price_history').insert({
      coin_id: coin.id,
      provider,
      provider_asset_id: coin.coingecko_id,
      market_cap_usd: marketCapUsd,
      volume_24h_usd: volume24hUsd,
      price_usd: priceUsd,
      fp_price: fpPrice,
      fp_pricing_version: cfg.version,
      pricing_config: cfg,
      observed_at: observedAt,
      fetched_at: now,
    });
    updated++;
  }
}

const lockArg = process.argv.find((a) => a.startsWith('--lock-competition='));
if (lockArg) {
  const competitionId = lockArg.split('=')[1];
  const { data, error: lockErr } = await admin.rpc('lock_competition_coin_prices', { p_competition_id: competitionId });
  if (lockErr) throw lockErr;
  console.log(JSON.stringify({ ok: true, updated, lockedRows: data, competitionId }));
} else {
  console.log(JSON.stringify({ ok: true, updated, lockedRows: 0 }));
}
