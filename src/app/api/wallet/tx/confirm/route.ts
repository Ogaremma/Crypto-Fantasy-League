import { NextResponse } from 'next/server';
import { getCurrentProfile, getCurrentUser } from '@backend/auth/guards';
import { confirmParticipantTxAuthorization } from '@backend/wallet/tx-authorization';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  const profile = await getCurrentProfile();
  if (!profile || profile.status !== 'active') {
    return NextResponse.json({ error: 'Account is not active.' }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.authorizationId !== 'string') {
    return NextResponse.json({ error: 'authorizationId is required.' }, { status: 400 });
  }

  const res = await confirmParticipantTxAuthorization({
    userId: user.id,
    authorizationId: body.authorizationId,
  });
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  return NextResponse.json(res);
}
