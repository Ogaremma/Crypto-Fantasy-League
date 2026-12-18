import { NextResponse } from 'next/server';
import { getCurrentProfile, getCurrentUser } from '@backend/auth/guards';
import { issuePasskeyRegistrationChallenge } from '@backend/wallet/passkey';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function POST() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  if (!user.email_confirmed_at || !user.email) {
    return NextResponse.json({ error: 'Verify your email before enrolling a passkey.' }, { status: 403 });
  }
  const profile = await getCurrentProfile();
  if (!profile || profile.status !== 'active') {
    return NextResponse.json({ error: 'Account is not active.' }, { status: 403 });
  }
  const res = await issuePasskeyRegistrationChallenge({
    userId: user.id,
    email: user.email,
    displayName: (profile as { username?: string | null }).username ?? user.email,
  });
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  return NextResponse.json(res);
}
