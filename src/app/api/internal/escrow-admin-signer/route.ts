import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import {
  executeHostedAdminIntentViaTurnkey,
  isHostedEscrowAdminSigningEnabled,
} from '@backend/signing/hosted-admin';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function isAuthorized(request: Request): boolean {
  const expected = process.env.ESCROW_ADMIN_SIGNER_SECRET?.trim();
  if (!expected) return false;
  const header = request.headers.get('x-escrow-admin-signer-secret')?.trim();
  if (header) return safeEqual(header, expected);
  const auth = request.headers.get('authorization')?.trim();
  if (auth && /^Bearer\s+/i.test(auth)) {
    const token = auth.replace(/^Bearer\s+/i, '').trim();
    if (token) return safeEqual(token, expected);
  }
  return false;
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }
  if (!isHostedEscrowAdminSigningEnabled()) {
    return NextResponse.json({ ok: false, error: 'Hosted escrow admin signing is disabled.' }, { status: 503 });
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.intentId !== 'string' || typeof body.dryRun !== 'boolean') {
    return NextResponse.json({ ok: false, error: 'intentId and explicit boolean dryRun are required.' }, { status: 400 });
  }

  const res = await executeHostedAdminIntentViaTurnkey({
    intentId: body.intentId,
    dryRun: body.dryRun,
    workerId: typeof body.workerId === 'string' ? body.workerId.slice(0, 64) : undefined,
  });
  if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: res.status });
  return NextResponse.json(res);
}
