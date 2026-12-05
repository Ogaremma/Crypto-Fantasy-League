# Project Structure

## Summary
- Single Next.js (App Router) app; **not** a separate frontend/backend server split.
- **Frontend/UI:** `src/app` (routes/layouts/pages/route handlers) + `src/components`.
- **Backend (server-only logic):** `backend/` (auth guards/rate-limit, Supabase service client, admin data/actions, wallet provider/service).
- **Shared (cross-runtime safe):** `shared/` (types, auth validation/roles/route rules/action-state).
- **Database:** `supabase/migrations` + config.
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
- `frontend/lib/supabase/client.ts` - browser Supabase client (mapped by alias).
- `src/lib/supabase.ts` and `src/lib/auth/*`, `src/lib/supabase/*`, `src/lib/admin/*`, `src/lib/wallet/*` remain as compatibility re-export shims to avoid breaking imports.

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
