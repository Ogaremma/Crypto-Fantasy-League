/**
 * Backwards-compatible entry point.
 *
 * Prefer the explicit modules:
 * - `@/lib/supabase/client` for Client Components
 * - `@/lib/supabase/server` for Server Components / Actions / Route Handlers
 */
export { getSupabaseBrowserClient } from '@/lib/supabase/client';
