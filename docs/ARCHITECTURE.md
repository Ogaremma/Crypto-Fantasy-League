# Architecture

## Overview
- **Frontend (Next.js App Router):** `src/app` (routes/layouts/pages/route handlers) and `src/components` (UI). Runs in browser + server runtimes depending on file.
- **Backend (server-only domain logic):** `backend/` holds privileged/server business logic that must not be imported by client components (Supabase service-role/admin data, auth guards, wallet service/provider logic).
- **Shared (safe cross-runtime):** `shared/` holds pure types/schemas/constants usable by frontend and server code (`shared/types`, `shared/auth` validation/roles/route rules).
- **Database:** `supabase/` migrations/config. SQL is source-of-truth for schema/RLS; no migrations applied by this reorg.
- **Blockchain:** `contracts/` Foundry project (Solidity, tests, scripts/config). Kept separate from Next.js runtime.
- **Tests:** `tests/` for Jest unit/component tests moved from `src/**/__tests__`; contract tests remain in `contracts/test`.

## Runtime boundaries
- Client components (`"use client"`) may import from `src/components`, `src/lib` client-safe modules, and `shared/*`.
- Server components/actions/route handlers may import `shared/*`, `backend/*`, and server-safe `src/lib/*`.
- Never import `backend/supabase/server.ts` service-role client, `backend/admin/*`, or secrets into client components.
- `src/lib/supabase/server.ts` compatibility path was removed; use `@/lib/supabase/server` (mapped to `backend/supabase/server.ts`).

## Path aliases
- `@/*` -> `src/*` (existing app code)
- `@/types/*` and `@/types` -> `shared/types/*`
- `@/lib/auth/{validation,action-state,roles,route-access}` -> `shared/auth/*`
- `@/lib/auth/{guards,rate-limit}` -> `backend/auth/*`
- `@/lib/supabase/server` -> `backend/supabase/server.ts`
- `@/lib/supabase/client` -> `frontend/lib/supabase/client.ts` (client-safe)
- `@/lib/admin/*` -> `backend/admin/*`
- `@/lib/wallet/*` -> `backend/wallet/*`

## Why Next.js app stays under `src/app`
Next.js App Router requires special file conventions (`page.tsx`, `layout.tsx`, route handlers). The route tree remains in `src/app` to avoid routing regressions; the reorg separates backend/shared concerns by module ownership and import boundaries rather than breaking framework conventions.
