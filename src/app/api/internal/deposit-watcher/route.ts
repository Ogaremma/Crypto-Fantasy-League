import crypto from 'node:crypto';
import { NextResponse } from 'next/server';
import {
  runBaseSepoliaDepositWatcherCycle,
  serializeWatcherCycleSummary,
} from '@backend/custodial-usdc/watcher';
import { getConfiguredEscrowAddress } from '@backend/escrow/client';
import { isDepositWatcherEnabled } from '@/lib/config';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractProvidedSecret(request: Request): string | null {
  const headerSecret = request.headers.get('x-deposit-watcher-secret')?.trim();
  if (headerSecret) return headerSecret;

  const authHeader = request.headers.get('authorization')?.trim();
  if (authHeader && /^Bearer\s+/i.test(authHeader)) {
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (token) return token;
  }

  return null;
}

function isAuthorized(request: Request): boolean {
  const expected = process.env.DEPOSIT_WATCHER_SECRET?.trim();
  if (!expected) return false;
  const provided = extractProvidedSecret(request);
  if (!provided) return false;
  return safeEqual(provided, expected);
}

function sanitizeErrorMessage(err: unknown): string {
  let msg = err instanceof Error ? err.message : 'Deposit watcher scan failed';
  const sensitiveValues = [
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim(),
    process.env.DEPOSIT_WATCHER_SECRET?.trim(),
  ].filter((v): v is string => Boolean(v && v.length >= 8));

  for (const secret of sensitiveValues) {
    if (msg.includes(secret)) {
      msg = msg.split(secret).join('[redacted-secret]');
    }
  }

  // Redact embedded RPC URL paths/API keys, JWTs, Supabase secret keys, and 64-hex private keys
  return msg
    .replace(/(https?:\/\/[^\s/?#]+)\/[^\s]*/gi, '$1/[redacted-path]')
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '[redacted-jwt]')
    .replace(/sb_secret_[A-Za-z0-9_-]+/g, '[redacted-secret]')
    .replace(/\b0x[a-fA-F0-9]{64}\b/g, '[redacted-hex64]');
}

export async function POST(request: Request) {
  if (!isAuthorized(request)) {
    console.warn('[DepositWatcher][API][UNAUTHORIZED] Rejected unauthorized request to /api/internal/deposit-watcher');
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 });
  }

  if (!isDepositWatcherEnabled()) {
    console.warn('[DepositWatcher][API][DISABLED] Deposit watcher is disabled (DEPOSIT_WATCHER_ENABLED != true)');
    return NextResponse.json(
      { ok: false, error: 'Deposit watcher is disabled' },
      { status: 503 }
    );
  }

  const body = await request.json().catch(() => null);
  if (typeof body?.dryRun !== 'boolean') {
    return NextResponse.json({ ok: false, error: 'An explicit boolean dryRun is required.' }, { status: 400 });
  }
  const dryRun = body.dryRun;

  try {
    const escrowAddress = getConfiguredEscrowAddress();
    const treasuryRaw = process.env.TREASURY_ADDRESS?.trim();
    const extraTreasuryAddresses: `0x${string}`[] = [];
    if (escrowAddress) extraTreasuryAddresses.push(escrowAddress);
    if (treasuryRaw && /^0x[a-fA-F0-9]{40}$/.test(treasuryRaw)) {
      extraTreasuryAddresses.push(treasuryRaw as `0x${string}`);
    }
    const summary = await runBaseSepoliaDepositWatcherCycle({
      dryRun,
      extraTreasuryAddresses: extraTreasuryAddresses.length > 0 ? extraTreasuryAddresses : undefined,
    });
    const serialized = serializeWatcherCycleSummary(summary);
    const httpStatus = summary.status === 'ok' ? 200 : 503;

    return NextResponse.json(
      {
        ok: summary.status === 'ok',
        ...serialized,
      },
      { status: httpStatus }
    );
  } catch (err) {
    const message = sanitizeErrorMessage(err);
    console.error('[DepositWatcher][API][ERROR]', JSON.stringify({ error: message }));
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
