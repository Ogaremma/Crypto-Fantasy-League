import { NextResponse } from 'next/server';
import { getMarketCatalogue } from '@backend/market-data/catalogue';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const q = searchParams.get('q')?.trim() || undefined;
  const page = Number(searchParams.get('page') ?? '1');
  const perPage = Number(searchParams.get('perPage') ?? '25');
  const sort = (searchParams.get('sort') as string) || 'market_cap_desc';
  const allowed = new Set(['market_cap_desc','market_cap_asc','volume_desc','change_desc','change_asc','price_desc','price_asc']);
  const safeSort = allowed.has(sort) ? sort as any : 'market_cap_desc';

  try {
    const data = await getMarketCatalogue({ search: q, page: Number.isFinite(page) ? page : 1, perPage: Number.isFinite(perPage) ? perPage : 25, sort: safeSort });
    return NextResponse.json(data, { headers: { 'cache-control': 'no-store' } });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to load market catalogue';
    return NextResponse.json({ error: message }, { status: 502 });
  }
}
