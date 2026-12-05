# Project Structure

## Summary
- Single Next.js (App Router) app; **not** a separate frontend/backend server split.
- **Frontend/UI (Next.js-owned):** `src/app` (routes/layouts/pages/route handlers) + `src/components` (client/server UI components).
- **Frontend browser support module:** `frontend/lib/supabase/client.ts` (authoritative browser Supabase client).
- **Backend (server-only logic):** `backend/` (auth guards/rate-limit, Supabase server/service-role clients, admin data/actions, wallet provider/service).
- **Shared (cross-runtime safe):** `shared/` (types, auth validation/roles/route rules/action-state).
- **Database:** `supabase/migrations` + config (SQL source of truth; not auto-applied).
- **Blockchain:** `contracts/` (Foundry; isolated from Next app runtime).
- **Docs/tests:** `docs/`, Jest tests in `src/lib/__tests__` (existing convention retained).

## Top-level

| Path | Purpose |
|---|---|
| `src/app/` | Next.js routes/pages/layouts + route handlers (`api/`, `auth/`) |
| `src/components/` | Reusable UI/client components |
| `src/lib/` | App utilities + compatibility re-export shims for moved modules |
| `backend/` | Server-only business/data logic (no client imports) |
| `shared/` | Shared types/schemas/rules safe for server/client use |
| `supabase/` | DB migrations/config (not auto-applied) |
| `contracts/` | Solidity/Foundry project |
| `docs/` | Project/architecture/audit docs |
| `public/` | Static assets |
| `scripts/` | Helper scripts |

## Backend (`backend/`)
- `backend/auth/guards.ts` - server auth/profile/admin guards.
- `backend/auth/rate-limit.ts` - in-memory rate limiter.
- `backend/supabase/server.ts` - Supabase server/service-role clients.
- `backend/admin/data.ts` / `actions.ts` - admin data/actions (service-role).
- `backend/wallet/provider.ts` / `service.ts` - wallet config/idempotent record logic.

## Shared (`shared/`)
- `shared/types/index.ts`, `shared/types/database.ts` - app/domain + Supabase DB types.
- `shared/auth/validation.ts` - Zod input/redirect validation.
- `shared/auth/roles.ts`, `route-access.ts`, `action-state.ts` - shared auth rules/types.

## Frontend support
- `frontend/lib/supabase/client.ts` - authoritative browser Supabase client (used by client components via `@frontend/lib/supabase/client`).
- `src/lib/supabase.ts` - small backwards-compatible browser-client barrel re-export only (no server code, no duplicate implementation). No source imports currently use `@/lib/supabase`.

## Duplicate-cleanup status
- Old compatibility shim files under `src/lib/auth/*`, `src/lib/supabase/{server,client}.ts`, `src/lib/admin/*`, and `src/lib/wallet/*` were removed after imports were migrated to authoritative modules.
- `formatUSDC` authoritative implementation: `src/lib/utils.ts` (`src/lib/demo-fixtures.ts` re-exports it).
- `calculatePercentageChange` authoritative implementation: `src/lib/utils.ts` (`src/lib/price-oracle.ts` imports/re-exports it).
- See `docs/DUPLICATE_CODE_AUDIT.md` and `docs/DEPENDENCY_SECURITY_AUDIT.md`.

## Database (`supabase/migrations/`)
- `20241203000000_initial_schema.sql` - core tables/enums/constraints.
- `20241203000001_rls_policies.sql` - RLS policies.
- `20241203000002_seed_coins.sql` - 9 seeded coins (FP NULL, inactive).
- `20241204000000_auth_profiles_roles_wallets.sql` - auth/profile/role/wallet/audit hardening.
- `20241205000000_admin_competitions.sql` - competition publish/pause fields.

## Blockchain (`contracts/`)
- `contracts/src/CompetitionManager.sol` - prototype contract.
- `contracts/test/CompetitionManager.t.sol` - Foundry tests.
- `contracts/foundry.toml`, `foundry.lock` - Foundry config/lock.
- `contracts/lib/` is gitignored (local dependency install; not tracked).

## Intentionally left in place
- `src/app/*` route tree (Next.js required conventions).
- Existing `src/lib` domain utilities (`squad-validation.ts`, `demo-fixtures.ts`, `price-oracle.ts`, etc.) to minimize regression risk.
- `contracts/` location and Foundry setup.
- Env var names and `.env.local` (untouched).
