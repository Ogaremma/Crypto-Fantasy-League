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
import { sanitizeNextPath } from '@shared/auth/validation';
import type { Database } from '@/types/database';
import { fetchSupabaseWithTimeout } from '@backend/supabase/fetch';

function hasSupabaseAuthCookie(request: NextRequest): boolean {
  return request.cookies.getAll().some((c) => c.name.startsWith('sb-'));
}

export async function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  // Demo mode / unconfigured Supabase: do not block exploration of the local UI.
  // Admin routes still fail closed in their server layout.
  if (!isSupabaseConfigured()) {
    return NextResponse.next();
  }

  const protectedRoute = isProtectedPath(pathname);
  const authRoute = isAuthPath(pathname);

  // Fast path: anonymous visitors on public routes with no Supabase session cookie
  // do not need a blocking Supabase Auth network round-trip in middleware.
  if (!protectedRoute && !authRoute && !hasSupabaseAuthCookie(request)) {
    return NextResponse.next();
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient<Database>(
    getSupabaseUrl() as string,
    getSupabasePublishableKey() as string,
    {
      global: { fetch: fetchSupabaseWithTimeout },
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

  if (!user && protectedRoute) {
    const url = request.nextUrl.clone();
    const redirect = buildLoginRedirect(pathname, search);
    const parsed = new URL(redirect, request.url);
    url.pathname = parsed.pathname;
    url.search = parsed.search;
    return NextResponse.redirect(url);
  }

  if (user && !user.email_confirmed_at) {
    if (protectedRoute || authRoute) {
      const url = request.nextUrl.clone();
      url.pathname = '/verify-email';
      url.search = user.email ? `?email=${encodeURIComponent(user.email)}` : '';
      return NextResponse.redirect(url);
    }
  }

  // Run profile status and MFA assurance checks in parallel instead of serially.
  if (user && (protectedRoute || authRoute)) {
    const needProfileCheck = !matchesPrefix(pathname, '/auth/signout');
    const needMfaCheck = protectedRoute && !matchesPrefix(pathname, '/mfa-challenge');

    const [profileRes, assuranceRes] = await Promise.all([
      needProfileCheck
        ? supabase.from('profiles').select('status').eq('id', user.id).maybeSingle()
        : Promise.resolve({ data: null }),
      needMfaCheck
        ? supabase.auth.mfa.getAuthenticatorAssuranceLevel()
        : Promise.resolve({ data: null }),
    ]);

    if (profileRes.data && profileRes.data.status !== 'active') {
      const url = request.nextUrl.clone();
      url.pathname = '/auth/signout';
      url.search = '?reason=account_unavailable';
      return NextResponse.redirect(url);
    }

    if (
      assuranceRes.data?.nextLevel === 'aal2' &&
      assuranceRes.data.currentLevel !== 'aal2'
    ) {
      const url = request.nextUrl.clone();
      url.pathname = '/mfa-challenge';
      url.search = `?next=${encodeURIComponent(`${pathname}${search}`)}`;
      return NextResponse.redirect(url);
    }
  }

  if (user && authRoute) {
    const destination = new URL(
      sanitizeNextPath(request.nextUrl.searchParams.get('next')),
      request.url
    );
    const url = request.nextUrl.clone();
    url.pathname = destination.pathname;
    url.search = destination.search;
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  matcher: [
    /*
     * Run on application routes only. Skip Next internals, static files,
     * public/internal APIs (which enforce their own auth/rate-limiting), and images.
     */
    '/((?!_next/static|_next/image|favicon.ico|api/market/|api/internal/|api/username/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|css|js|map)$).*)',
  ],
};
