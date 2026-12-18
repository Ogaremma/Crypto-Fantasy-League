import { NextResponse } from 'next/server';
import { getCurrentProfile, getCurrentUser } from '@backend/auth/guards';
import { isTurnkeyPasskeyEnrollmentEnabled, listActivePasskeysForUser } from '@backend/wallet/passkey';
import { isSupabaseConfigured } from '@/lib/config';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET() {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ error: 'Supabase is not configured.' }, { status: 503 });
  }
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: 'Authentication required.' }, { status: 401 });
  const profile = await getCurrentProfile();
  if (!profile || profile.status !== 'active') {
    return NextResponse.json({ error: 'Account is not active.' }, { status: 403 });
  }
  const passkeys = await listActivePasskeysForUser(user.id);
  return NextResponse.json({ enabled: isTurnkeyPasskeyEnrollmentEnabled(), passkeys });
}
