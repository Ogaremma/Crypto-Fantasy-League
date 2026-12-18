import { NextResponse, type NextRequest } from 'next/server';
import type { EmailOtpType } from '@supabase/supabase-js';
import { isSupabaseConfigured } from '@/lib/config';
import { getSupabaseServerClient } from '@backend/supabase/server';
import { provisionInAppWalletForUser } from '@backend/wallet/service';
import { sanitizeNextPath } from '@shared/auth/validation';

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const tokenHash = url.searchParams.get('token_hash');
  const type = url.searchParams.get('type') as EmailOtpType | null;
  const next = sanitizeNextPath(url.searchParams.get('next'), '/onboarding');

  if (!isSupabaseConfigured()) {
    return NextResponse.redirect(new URL('/login?error=supabase_not_configured', request.url));
  }

  if (!tokenHash || !type) {
    return NextResponse.redirect(new URL('/login?error=missing_token', request.url));
  }

  try {
    const supabase = await getSupabaseServerClient();
    const { data, error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type,
    });

    if (error) {
      return NextResponse.redirect(new URL('/login?error=verification_failed', request.url));
    }

    if (data?.user?.id) {
      await provisionInAppWalletForUser(data.user.id).catch(() => null);
    }
  } catch {
    return NextResponse.redirect(new URL('/login?error=verification_failed', request.url));
  }

  return NextResponse.redirect(new URL(next, request.url));
}
