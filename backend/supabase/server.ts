import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import {
  getSupabasePublishableKey,
  getSupabaseUrl,
  isSupabaseConfigured,
  env,
} from '@/lib/config';
import type { Database } from '@/types/database';

type CookieStore = Awaited<ReturnType<typeof cookies>>;
type CookieSetOptions = Parameters<CookieStore['set']>[2];
type CookieToSet = { name: string; value: string; options: CookieSetOptions };

export async function getSupabaseServerClient() {
  if (!isSupabaseConfigured()) {
    throw new Error(
      'Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY in .env.local.'
    );
  }

  const cookieStore = await cookies();

  return createServerClient<Database>(
    getSupabaseUrl() as string,
    getSupabasePublishableKey() as string,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet: CookieToSet[]) {
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, options);
            });
          } catch {
            // Called from a Server Component. The middleware refreshes cookies.
          }
        },
      },
    }
  );
}

/**
 * Server-only Supabase client using the service role key.
 * Never import this module into a Client Component.
 */
export function getSupabaseServiceClient() {
  if (!env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is not configured');
  }
  if (!getSupabaseUrl()) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL is not configured');
  }

  return createClient<Database>(getSupabaseUrl() as string, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}
