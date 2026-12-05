# Architecture

## Overview
- **Frontend (Next.js App Router):** `src/app` (routes/layouts/pages/route handlers) and `src/components` (UI). Runs in browser + server runtimes depending on file.
- **Frontend browser support (`frontend/`):** `frontend/lib/supabase/client.ts` is the authoritative browser Supabase client for Client Components.
- **Backend (server-only domain logic):** `backend/` holds privileged/server business logic that must not be imported by client components (Supabase server/service-role clients, auth guards/rate limiting, admin data/actions, wallet service/provider logic).
- **Shared (safe cross-runtime):** `shared/` holds pure types/schemas/rules usable by frontend and server code (`shared/types`, `shared/auth` validation/roles/route-access/action-state).
- **Database:** `supabase/` migrations/config. SQL is source-of-truth for schema/RLS; no migrations are auto-applied.
- **Blockchain:** `contracts/` Foundry project (Solidity, tests, scripts/config). Kept separate from Next.js runtime.
- **Tests:** Jest tests remain under `src/lib/__tests__` (existing convention). Contract tests remain in `contracts/test`.

## Runtime boundaries
- Client components (`"use client"`) may import from `src/components`, client-safe `src/lib/*`, `frontend/*`, and `shared/*`.
- Server components/actions/route handlers may import `shared/*`, `backend/*`, and server-safe `src/lib/*`.
- Never import `backend/supabase/server.ts` service-role client, `backend/admin/*`, or secrets into client components.
- Browser code must use `@frontend/lib/supabase/client` (or the `src/lib/supabase.ts` browser-only barrel) and must not use service-role env vars.
- `middleware.ts` may use server-safe anon Supabase client logic for session refresh/routing, but not service-role admin logic.

## Current authoritative module locations
- `frontend/lib/supabase/client.ts` - browser Supabase client.
- `backend/supabase/server.ts` - server anon-cookie client + service-role client.
- `backend/auth/guards.ts`, `backend/auth/rate-limit.ts` - server auth guards / rate limiting.
- `backend/admin/data.ts`, `backend/admin/actions.ts` - admin reads/writes (service-role).
- `backend/wallet/provider.ts`, `backend/wallet/service.ts` - wallet provider boundary / idempotent provisioning records.
- `shared/auth/*` - validation, roles, route-access rules, action-state types.
- `shared/types/*` - shared domain/database types.

## Compatibility note
- `src/lib/supabase.ts` remains as a small backwards-compatible browser barrel that re-exports `getSupabaseBrowserClient` only. It is not an authoritative server/client implementation.
- Old re-export shims under `src/lib/auth/*`, `src/lib/supabase/{server,client}.ts`, `src/lib/admin/*`, and `src/lib/wallet/*` were removed after import migration.

## Path aliases (current)
- `@/*` -> `src/*`
- `@/types/*` and `@/types` -> `shared/types/*`
- `@shared/*` -> `shared/*`
- `@backend/*` -> `backend/*`
- `@frontend/*` -> `frontend/*`

## Why Next.js app stays under `src/app`
Next.js App Router requires special file conventions (`page.tsx`, `layout.tsx`, route handlers). The route tree remains in `src/app` to avoid routing regressions; backend/shared concerns are separated by module ownership and import boundaries rather than by breaking framework conventions.
