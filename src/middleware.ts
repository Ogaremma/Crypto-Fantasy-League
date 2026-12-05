import { NextResponse, type NextRequest } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import {
  getSupabasePublishableKey,
  getSupabaseUrl,
  isSupabaseConfigured,
} from '@/lib/config';
import {
  buildLoginRedirect,
  isAuthPath,
  isProtectedPath,
  matchesPrefix,
} from '@shared/auth/route-access';
import type { Database } from '@/types/database';

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // Demo mode / unconfigured Supabase: do not block exploration of the local UI.
  // Admin routes still fail closed in their server layout.
  if (!isSupabaseConfigured()) {
    return NextResponse.next();
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient<Database>(
    getSupabaseUrl() as string,
    getSupabasePublishableKey() as string,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options: Parameters<NextResponse['cookies']['set']>[2] }[]) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Refresh the session, if any. Never trust getSession() for authorization.
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user && isProtectedPath(pathname)) {
    const url = request.nextUrl.clone();
    const redirect = buildLoginRedirect(pathname, search);
    const parsed = new URL(redirect, request.url);
    url.pathname = parsed.pathname;
    url.search = parsed.search;
    return NextResponse.redirect(url);
  }

  if (user && !user.email_confirmed_at) {
    if (isProtectedPath(pathname) || isAuthPath(pathname)) {
      const url = request.nextUrl.clone();
      url.pathname = '/verify-email';
      url.search = user.email ? `?email=${encodeURIComponent(user.email)}` : '';
      return NextResponse.redirect(url);
    }
  }

  if (user && (isProtectedPath(pathname) || isAuthPath(pathname)) && !matchesPrefix(pathname, '/auth/signout')) {
    const { data: profile } = await supabase
      .from('profiles')
      .select('status')
      .eq('id', user.id)
      .maybeSingle();

    if (profile && profile.status !== 'active') {
      const url = request.nextUrl.clone();
      url.pathname = '/auth/signout';
      url.search = '?reason=account_unavailable';
      return NextResponse.redirect(url);
    }
  }

  if (user && isProtectedPath(pathname) && !matchesPrefix(pathname, '/mfa-challenge')) {
    const { data: assurance } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();

    if (assurance?.nextLevel === 'aal2' && assurance.currentLevel !== 'aal2') {
      const url = request.nextUrl.clone();
      url.pathname = '/mfa-challenge';
      url.search = `?next=${encodeURIComponent(`${pathname}${search}`)}`;
      return NextResponse.redirect(url);
    }
  }

  if (user && isAuthPath(pathname)) {
    const url = request.nextUrl.clone();
    url.pathname = '/dashboard';
    url.search = '';
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  matcher: [
    /*
     * Run on application routes only. Skip Next internals, static files and
     * image optimisation.
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|map)$).*)',
  ],
};
