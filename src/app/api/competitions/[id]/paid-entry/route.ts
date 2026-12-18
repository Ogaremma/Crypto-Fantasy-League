import { NextResponse } from 'next/server';
import { getCurrentProfile, getCurrentUser } from '@backend/auth/guards';
import { createPendingPaidCompetitionEntry, isPaidUsdcEntryEnabled } from '@backend/escrow/competition-entry';
import { isSupabaseConfigured } from '@/lib/config';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  if (!isPaidUsdcEntryEnabled()) {
    return NextResponse.json({ error: 'Paid USDC competition entries are disabled.' }, { status: 503 });
  }
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  if (!user.email_confirmed_at) {
    return NextResponse.json({ error: 'Verify your email before entering a paid competition.' }, { status: 403 });
  }
  const profile = await getCurrentProfile();
  if (!profile || profile.status !== 'active') {
    return NextResponse.json({ error: 'Account is not active.' }, { status: 403 });
  }

  const { id: competitionId } = await context.params;
  if (!UUID_RE.test(competitionId)) {
    return NextResponse.json({ error: 'Invalid competition ID.' }, { status: 400 });
  }

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const stakeRaw = typeof body?.stakeBaseUnits === 'string' || typeof body?.stakeBaseUnits === 'number'
    ? String(body.stakeBaseUnits).trim()
    : '';
  if (!/^\d{1,20}$/.test(stakeRaw)) {
    return NextResponse.json({ error: 'Valid integer stakeBaseUnits is required.' }, { status: 400 });
  }

  const res = await createPendingPaidCompetitionEntry({
    userId: user.id,
    competitionId,
    stakeBaseUnits: BigInt(stakeRaw),
  });
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  return NextResponse.json({ ...res, nextStep: 'approveEntry' });
}
