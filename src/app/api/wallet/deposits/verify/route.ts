import { NextResponse } from 'next/server';
import { getCurrentProfile, getCurrentUser } from '@backend/auth/guards';
import { verifyAndCreditBaseSepoliaDeposit } from '@backend/custodial-usdc/service';
import { assertTestnetOnly, isSupabaseConfigured } from '@/lib/config';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  try {
    assertTestnetOnly('Base Sepolia USDC deposit verification');
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Deposit verification is unavailable.' },
      { status: 503 }
    );
  }
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  if (!user.email_confirmed_at) {
    return NextResponse.json({ error: 'Verify your email before verifying deposits.' }, { status: 403 });
  }
  const profile = await getCurrentProfile();
  if (!profile || profile.status !== 'active') {
    return NextResponse.json({ error: 'Account is not active.' }, { status: 403 });
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const txHash = typeof body?.txHash === 'string' ? body.txHash.trim() : '';
  if (!/^0x[a-fA-F0-9]{64}$/.test(txHash)) {
    return NextResponse.json({ error: 'Valid Base Sepolia transaction hash (0x + 64 hex) is required.' }, { status: 400 });
  }

  const res = await verifyAndCreditBaseSepoliaDeposit({
    txHash: txHash as `0x${string}`,
    recipientUserId: user.id,
  });
  if (!res.ok) return NextResponse.json({ ok: false, error: res.error }, { status: 409 });
  return NextResponse.json(res);
}
