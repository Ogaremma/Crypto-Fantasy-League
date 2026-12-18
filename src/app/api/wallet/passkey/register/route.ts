import { NextResponse } from 'next/server';
import { getCurrentProfile, getCurrentUser } from '@backend/auth/guards';
import { registerTurnkeyPasskey } from '@backend/wallet/passkey';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  if (!user.email_confirmed_at) {
    return NextResponse.json({ error: 'Verify your email before enrolling a passkey.' }, { status: 403 });
  }
  const profile = await getCurrentProfile();
  if (!profile || profile.status !== 'active') {
    return NextResponse.json({ error: 'Account is not active.' }, { status: 403 });
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: 'JSON body required.' }, { status: 400 });

  const attestation = (body.attestation && typeof body.attestation === 'object' ? body.attestation : body) as Record<string, unknown>;
  const res = await registerTurnkeyPasskey({
    userId: user.id,
    challengeId: String(body.challengeId ?? ''),
    authenticatorName: typeof body.authenticatorName === 'string' ? body.authenticatorName : undefined,
    credentialId: String(attestation.credentialId ?? ''),
    clientDataJson: String(attestation.clientDataJson ?? attestation.clientDataJSON ?? ''),
    attestationObject: String(attestation.attestationObject ?? ''),
    transports: attestation.transports,
  });
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  return NextResponse.json(res);
}
