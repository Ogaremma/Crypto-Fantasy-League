import 'server-only';

import { env } from '@/lib/config';
import { inferCanonicalCategory } from '@/lib/core-characters';
import { isStablecoinAsset } from '@/lib/stablecoins';
import type { MarketAsset, MarketAssetDetail, MarketCatalogueQuery, MarketCatalogueResult, MarketDataProvider } from '../types';

type CGMarket = {
  id: string;
  symbol: string;
  name: string;
  image?: string;
  current_price: number | null;
  market_cap: number | null;
  market_cap_rank: number | null;
  total_volume: number | null;
  price_change_percentage_24h: number | null;
  last_updated?: string;
};

type CGDetail = {
  id: string;
  symbol: string;
  name: string;
  image?: { large?: string; small?: string };
  market_cap_rank?: number | null;
  last_updated?: string;
  description?: { en?: string };
  links?: { homepage?: string[] };
  platforms?: Record<string, string>;
  market_data?: {
    current_price?: { usd?: number };
    market_cap?: { usd?: number };
    total_volume?: { usd?: number };
    price_change_percentage_24h?: number;
  };
};

const PROVIDER = 'coingecko' as const;

/**
 * Short process-local cooldown when CoinGecko returns HTTP 429 so we stop
 * hammering the upstream rate limit and immediately fall back to stale cache.
 */
let rateLimitedUntilMs = 0;

export function resetCoinGeckoRateLimitState(): void {
  rateLimitedUntilMs = 0;
}

export class CoinGeckoRateLimitError extends Error {
  readonly retryAfterMs: number;
  constructor(message: string, retryAfterMs: number) {
    super(message);
    this.name = 'CoinGeckoRateLimitError';
    this.retryAfterMs = retryAfterMs;
  }
}

function baseUrl(): string {
  return (process.env.COINGECKO_BASE_URL || 'https://api.coingecko.com/api/v3').replace(/\/$/, '');
}

function apiKey(): string | undefined {
  const key = process.env.COINGECKO_DEMO_API_KEY || process.env.COINGECKO_API_KEY;
  return key && key.trim() ? key.trim() : undefined;
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function parseRetryAfterMs(headerValue: string | null): number {
  if (!headerValue) return 25_000;
  const secs = Number(headerValue);
  if (Number.isFinite(secs) && secs > 0) {
    return Math.min(60_000, Math.max(5_000, Math.round(secs * 1000)));
  }
  return 25_000;
}

async function fetchJson<T>(
  path: string,
  params: Record<string, string | number | undefined>,
  opts?: { timeoutMs?: number; retries?: number }
): Promise<T> {
  const now = Date.now();
  if (now < rateLimitedUntilMs) {
    const remainingMs = rateLimitedUntilMs - now;
    throw new CoinGeckoRateLimitError(
      `CoinGecko rate limit cooldown active (${Math.ceil(remainingMs / 1000)}s remaining).`,
      remainingMs
    );
  }

  const url = new URL(`${baseUrl()}${path}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '') url.searchParams.set(k, String(v));
  }
  const key = apiKey();
  const headerName = process.env.COINGECKO_API_HEADER || 'x-cg-demo-api-key';
  const headers: Record<string, string> = { accept: 'application/json' };
  if (key) {
    headers[headerName] = key;
    if (headerName === 'x-cg-demo-api-key') url.searchParams.set('x_cg_demo_api_key', key);
  }

  const configuredTimeout = Number(process.env.MARKET_DATA_TIMEOUT_MS ?? 6000);
  const timeoutMs = opts?.timeoutMs ?? (Number.isFinite(configuredTimeout) && configuredTimeout > 0 ? Math.min(15_000, configuredTimeout) : 6000);
  const retries = opts?.retries ?? 1;
  let lastErr: unknown;

  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url.toString(), { headers, signal: ctrl.signal, cache: 'no-store' });
      if (res.status === 429) {
        const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
        rateLimitedUntilMs = Date.now() + retryAfterMs;
        throw new CoinGeckoRateLimitError(
          `CoinGecko rate limit exceeded (429). Cooling down for ${Math.ceil(retryAfterMs / 1000)}s.`,
          retryAfterMs
        );
      }
      if (res.status >= 500 && res.status <= 599) {
        lastErr = new Error(`CoinGecko error ${res.status}`);
        if (attempt < retries) {
          await sleep(Math.min(1500, 350 * (attempt + 1)));
          continue;
        }
      }
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`CoinGecko request failed (${res.status}): ${text.slice(0, 200)}`);
      }
      return (await res.json()) as T;
    } catch (err) {
      if (err instanceof CoinGeckoRateLimitError) {
        throw err;
      }
      lastErr = err;
      if (attempt < retries) {
        await sleep(Math.min(1500, 350 * (attempt + 1)));
        continue;
      }
      throw err;
    } finally {
      clearTimeout(t);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('CoinGecko request failed');
}

function numOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function validAsset(a: CGMarket): MarketAsset | null {
  const currentPriceUsd = numOrNull(a.current_price);
  const marketCapUsd = numOrNull(a.market_cap);
  const volume24hUsd = numOrNull(a.total_volume);
  const change24hPct = numOrNull(a.price_change_percentage_24h);
  if (!a.id || !a.symbol || !a.name) return null;
  if (currentPriceUsd !== null && currentPriceUsd <= 0) return null;
  if (marketCapUsd !== null && marketCapUsd <= 0) return null;
  if (volume24hUsd !== null && volume24hUsd < 0) return null;
  return {
    provider: PROVIDER,
    providerAssetId: a.id,
    symbol: a.symbol.toUpperCase(),
    name: a.name,
    imageUrl: a.image ?? null,
    currentPriceUsd,
    marketCapUsd,
    volume24hUsd,
    change24hPct,
    marketCapRank: a.market_cap_rank ?? null,
    observedAt: a.last_updated ? new Date(a.last_updated).toISOString() : new Date().toISOString(),
  };
}

function sortToCg(sort: MarketCatalogueQuery['sort']): string {
  switch (sort) {
    case 'market_cap_asc': return 'market_cap_asc';
    case 'volume_desc': return 'volume_desc';
    case 'price_desc': return 'price_desc';
    case 'price_asc': return 'price_asc';
    case 'change_desc':
    case 'change_asc':
    case 'market_cap_desc':
    default: return 'market_cap_desc';
  }
}

function categoryToCgSlug(category?: string): string | undefined {
  if (!category) return undefined;
  switch (category.trim().toLowerCase()) {
    case 'l1': return 'layer-1';
    case 'l2': return 'layer-2';
    case 'defi': return 'decentralized-finance-defi';
    case 'gaming': return 'gaming';
    case 'rwa': return 'real-world-assets-rwa';
    default: return category.trim().toLowerCase();
  }
}

export class CoinGeckoMarketDataProvider implements MarketDataProvider {
  readonly id = PROVIDER;

  async listAssets(query: MarketCatalogueQuery): Promise<MarketCatalogueResult> {
    // CoinGecko allows up to 250 per page; user-facing catalogue requests are clamped lower upstream.
    const perPage = Math.min(250, Math.max(1, query.perPage || 25));
    const page = Math.max(1, query.page || 1);
    const fetchedAt = new Date().toISOString();

    if (query.search && query.search.trim()) {
      const s = await fetchJson<{ coins: Array<{ id: string; symbol?: string; name?: string }> }>('/search', { query: query.search.trim() });
      const coins = (s.coins ?? []).filter(
        (c) => c.id && !isStablecoinAsset({ symbol: c.symbol ?? '', name: c.name ?? '', providerAssetId: c.id })
      );
      const ids = coins.map((c) => c.id);
      const start = (page - 1) * perPage;
      const pageIds = ids.slice(start, start + perPage);
      const fetched = pageIds.length ? await this.getAssetsByIds(pageIds) : [];
      const assets = fetched.map((a) => ({
        ...a,
        category: a.category ?? inferCanonicalCategory(a.symbol, a.providerAssetId),
      }));
      return { assets, page, perPage, hasMore: start + perPage < ids.length, fetchedAt, provider: PROVIDER };
    }

    const cgCategory = categoryToCgSlug(query.category);
    const isMomentumSort = query.sort === 'change_desc' || query.sort === 'change_asc';
    const fetchPerPage = isMomentumSort && page === 1 ? Math.min(250, Math.max(perPage, 50)) : perPage;
    const raw = await fetchJson<CGMarket[]>('/coins/markets', {
      vs_currency: 'usd',
      order: sortToCg(query.sort),
      per_page: fetchPerPage,
      page,
      sparkline: 'false',
      price_change_percentage: '24h',
      locale: 'en',
      category: cgCategory,
    });
    let assets = (raw ?? [])
      .map(validAsset)
      .filter((a): a is MarketAsset => !!a)
      .map((a) => ({
        ...a,
        category: query.category ?? inferCanonicalCategory(a.symbol, a.providerAssetId),
      }));

    if (query.sort === 'change_desc') {
      assets = assets
        .sort((a, b) => (b.change24hPct ?? -Infinity) - (a.change24hPct ?? -Infinity))
        .slice(0, perPage);
    }
    if (query.sort === 'change_asc') {
      assets = assets
        .sort((a, b) => (a.change24hPct ?? Infinity) - (b.change24hPct ?? Infinity))
        .slice(0, perPage);
    }

    return { assets, page, perPage, hasMore: (raw ?? []).length >= fetchPerPage, fetchedAt, provider: PROVIDER };
  }

  async getAssetDetail(providerAssetId: string): Promise<MarketAssetDetail | null> {
    const raw = await fetchJson<CGDetail>(`/coins/${encodeURIComponent(providerAssetId)}`, {
      localization: 'false',
      tickers: 'false',
      market_data: 'true',
      community_data: 'false',
      developer_data: 'false',
      sparkline: 'false',
    });
    const base = validAsset({
      id: raw.id,
      symbol: raw.symbol,
      name: raw.name,
      image: raw.image?.large ?? raw.image?.small,
      current_price: raw.market_data?.current_price?.usd ?? null,
      market_cap: raw.market_data?.market_cap?.usd ?? null,
      market_cap_rank: raw.market_cap_rank ?? null,
      total_volume: raw.market_data?.total_volume?.usd ?? null,
      price_change_percentage_24h: raw.market_data?.price_change_percentage_24h ?? null,
      last_updated: raw.last_updated,
    });
    if (!base) return null;
    const platforms = raw.platforms ?? {};
    const platformEntry = Object.entries(platforms).find(([, addr]) => typeof addr === 'string' && addr.length > 0);
    return {
      ...base,
      description: raw.description?.en ?? null,
      homepageUrl: raw.links?.homepage?.find((h) => !!h) ?? null,
      network: platformEntry?.[0] ?? null,
      contractAddress: platformEntry?.[1] ?? null,
    };
  }

  async getAssetsByIds(providerAssetIds: string[]): Promise<MarketAsset[]> {
    if (providerAssetIds.length === 0) return [];
    const raw = await fetchJson<CGMarket[]>('/coins/markets', {
      vs_currency: 'usd',
      ids: providerAssetIds.join(','),
      per_page: Math.min(250, providerAssetIds.length),
      page: 1,
      sparkline: 'false',
      price_change_percentage: '24h',
      locale: 'en',
    });
    return (raw ?? []).map(validAsset).filter((a): a is MarketAsset => !!a);
  }
}

let sharedProvider: CoinGeckoMarketDataProvider | null = null;

export function getMarketDataProvider(): MarketDataProvider {
  const provider = (process.env.MARKET_DATA_PROVIDER || 'coingecko').toLowerCase();
  if (provider !== 'coingecko') {
    throw new Error(`Unsupported MARKET_DATA_PROVIDER: ${provider}`);
  }
  void env.NEXT_PUBLIC_SUPABASE_URL;
  if (!sharedProvider) {
    sharedProvider = new CoinGeckoMarketDataProvider();
  }
  return sharedProvider;
}
