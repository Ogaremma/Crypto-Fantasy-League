import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  getSupabasePublishableKey,
  getSupabaseUrl,
  isSupabaseConfigured,
  env,
} from '@/lib/config';
import type { Database } from '@/types/database';
import { fetchSupabaseWithTimeout } from './fetch';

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
      global: { fetch: fetchSupabaseWithTimeout },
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

let cachedServiceClient: { key: string; client: SupabaseClient<Database> } | null = null;

/**
 * Server-only Supabase client using the service role key.
 * Reuses a singleton client per (url, serviceKey) in-process to avoid recreating
 * clients on every database call. Never import this module into a Client Component.
 */
export function getSupabaseServiceClient() {
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is not configured');
  }
  const url = getSupabaseUrl();
  if (!url) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL is not configured');
  }

  const cacheKey = `${url}:${serviceKey.length}:${serviceKey.slice(-6)}`;
  if (cachedServiceClient && cachedServiceClient.key === cacheKey) {
    return cachedServiceClient.client;
  }

  const client = createClient<Database>(url, serviceKey, {
    global: { fetch: fetchSupabaseWithTimeout },
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
  cachedServiceClient = { key: cacheKey, client };
  return client;
}
