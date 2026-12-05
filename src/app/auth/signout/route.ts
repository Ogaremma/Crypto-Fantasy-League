import { NextResponse, type NextRequest } from 'next/server';
import { isSupabaseConfigured } from '@/lib/config';
import { getSupabaseServerClient } from '@backend/supabase/server';

export async function GET(request: NextRequest) {
  const reason = request.nextUrl.searchParams.get('reason');

  if (isSupabaseConfigured()) {
    try {
      const supabase = await getSupabaseServerClient();
      await supabase.auth.signOut();
    } catch {
      // The redirect still clears the user-facing session flow.
    }
  }

  const url = new URL('/login', request.url);
  if (reason === 'account_unavailable') {
    url.searchParams.set('error', 'account_unavailable');
  } else {
    url.searchParams.set('message', 'signed_out');
  }

  return NextResponse.redirect(url);
}
