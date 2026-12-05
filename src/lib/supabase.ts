/**
 * Backwards-compatible entry point.
 *
 * Prefer the explicit modules:
 * - `@frontend/lib/supabase/client` for Client Components
 * - `@backend/supabase/server` for Server Components / Actions / Route Handlers
 */
export { getSupabaseBrowserClient } from '@frontend/lib/supabase/client';
