import { NextResponse, type NextRequest } from 'next/server';
import { isSupabaseConfigured } from '@/lib/config';
import { getSupabaseServerClient } from '@backend/supabase/server';
import { provisionInAppWalletForUser } from '@backend/wallet/service';
import { sanitizeNextPath } from '@shared/auth/validation';

export async function GET(request: NextRequest) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const next = sanitizeNextPath(url.searchParams.get('next'));

  if (!isSupabaseConfigured()) {
    return NextResponse.redirect(new URL('/login?error=supabase_not_configured', request.url));
  }

  if (!code) {
    return NextResponse.redirect(new URL('/login?error=missing_code', request.url));
  }

  try {
    const supabase = await getSupabaseServerClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);

    if (error) {
      return NextResponse.redirect(new URL('/login?error=auth_callback_failed', request.url));
    }

    if (data?.user?.id) {
      await provisionInAppWalletForUser(data.user.id).catch(() => null);

      // Enforce account status & onboarding completion for OAuth sign-ins too (matches email/OTP login).
      const { data: profile } = await supabase
        .from('profiles')
        .select('status, onboarding_completed, username')
        .eq('id', data.user.id)
        .maybeSingle();

      if (profile && profile.status !== 'active') {
        await supabase.auth.signOut().catch(() => null);
        return NextResponse.redirect(new URL('/login?error=account_inactive', request.url));
      }

      if (next !== '/reset-password' && (!profile?.onboarding_completed || !profile?.username)) {
        const onboardingUrl =
          next === '/dashboard'
            ? '/onboarding'
            : `/onboarding?next=${encodeURIComponent(next)}`;
        return NextResponse.redirect(new URL(onboardingUrl, request.url));
      }
    }
  } catch {
    return NextResponse.redirect(new URL('/login?error=auth_callback_failed', request.url));
  }

  return NextResponse.redirect(new URL(next, request.url));
}
