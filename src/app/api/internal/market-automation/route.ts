import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import { runMarketAutomation } from '@backend/market-data/automation';

export const dynamic = 'force-dynamic';

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isAuthorized(request: Request): boolean {
  const secret = process.env.MARKET_AUTOMATION_SECRET?.trim();
  if (!secret) return false;
  const header = request.headers.get('x-market-automation-secret')?.trim();
  return Boolean(header && safeEqual(header, secret));
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  try {
    const result = await runMarketAutomation();
    return NextResponse.json(result, { status: result.ok ? 200 : 503 });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Market automation failed';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
