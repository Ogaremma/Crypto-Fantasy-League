import { createClient } from '@supabase/supabase-js';

export function getWorkerSupabaseServiceClient(env: NodeJS.ProcessEnv = process.env) {
  const url = env.SUPABASE_URL?.trim();
  const key = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url) throw new Error('SUPABASE_URL is required');
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY is required');
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
