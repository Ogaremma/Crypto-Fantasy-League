import { NextResponse, type NextRequest } from 'next/server';
import { isSupabaseConfigured } from '@/lib/config';
import { getSupabaseServerClient } from '@backend/supabase/server';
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
    const { error } = await supabase.auth.exchangeCodeForSession(code);

    if (error) {
      return NextResponse.redirect(new URL('/login?error=auth_callback_failed', request.url));
    }
  } catch {
    return NextResponse.redirect(new URL('/login?error=auth_callback_failed', request.url));
  }

  return NextResponse.redirect(new URL(next, request.url));
}
