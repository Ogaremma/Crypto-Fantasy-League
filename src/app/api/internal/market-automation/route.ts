import { NextResponse } from 'next/server';
import { runMarketAutomation } from '@backend/market-data/automation';

export const dynamic = 'force-dynamic';

function isAuthorized(request: Request): boolean {
  const secret = process.env.MARKET_AUTOMATION_SECRET;
  if (!secret) return false;
  const header = request.headers.get('x-market-automation-secret');
  return !!header && header === secret;
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const result = await runMarketAutomation();
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Market automation failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
