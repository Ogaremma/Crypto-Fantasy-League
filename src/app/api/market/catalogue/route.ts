import { NextResponse } from 'next/server';
import { getMarketCatalogue } from '@backend/market-data/catalogue';
import { CoinGeckoRateLimitError } from '@backend/market-data/providers/coingecko';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const q = searchParams.get('q')?.trim() || undefined;
  const category = searchParams.get('category')?.trim() || undefined;
  const minRankRaw = searchParams.get('minRank');
  const maxRankRaw = searchParams.get('maxRank');
  const minRank = minRankRaw ? Number(minRankRaw) : undefined;
  const maxRank = maxRankRaw ? Number(maxRankRaw) : undefined;
  const page = Number(searchParams.get('page') ?? '1');
  const perPage = Number(searchParams.get('perPage') ?? '25');
  const sort = (searchParams.get('sort') as string) || 'market_cap_desc';
  const allowed = new Set(['market_cap_desc', 'market_cap_asc', 'volume_desc', 'change_desc', 'change_asc', 'price_desc', 'price_asc']);
  const safeSort = allowed.has(sort) ? (sort as any) : 'market_cap_desc';

  try {
    const data = await getMarketCatalogue({
      search: q,
      category,
      minRank: minRank !== undefined && Number.isFinite(minRank) && minRank >= 1 ? minRank : undefined,
      maxRank: maxRank !== undefined && Number.isFinite(maxRank) && maxRank >= 1 ? maxRank : undefined,
      page: Number.isFinite(page) ? page : 1,
      perPage: Number.isFinite(perPage) ? perPage : 25,
      sort: safeSort,
    });
    const cacheHeader = data.isStale
      ? 'public, s-maxage=20, stale-while-revalidate=120'
      : 'public, s-maxage=60, stale-while-revalidate=300';
    return NextResponse.json(data, { headers: { 'cache-control': cacheHeader } });
  } catch (err) {
    if (err instanceof CoinGeckoRateLimitError) {
      return NextResponse.json(
        { error: 'Market data provider is temporarily rate-limited. Please retry shortly.' },
        {
          status: 503,
          headers: {
            'cache-control': 'no-store',
            'retry-after': String(Math.max(5, Math.ceil(err.retryAfterMs / 1000))),
          },
        }
      );
    }
    const message = err instanceof Error ? err.message : 'Failed to load market catalogue';
    return NextResponse.json({ error: message }, { status: 502, headers: { 'cache-control': 'no-store' } });
  }
}
