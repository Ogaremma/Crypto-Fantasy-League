# Duplicate Code / Structure Audit

Date: 2026-12-05 (local workspace)
Scope: post-reorg duplicate cleanup (no gameplay/schema/wallet/contract/feature changes)

## Method (verified)
- Inspected current working tree: `git status --short`, `git diff --stat`, recent commits (`ec8f58d`, `57ecfea`).
- Searched for old shim-path imports: `@/lib/auth/*`, `@/lib/supabase/server|client`, `@/lib/admin/*`, `@/lib/wallet/*`, and `@/lib/supabase` import forms across `src/ backend/ shared/ frontend/ docs/`.
- Inspected moved authoritative modules and old shim files before deletion.
- Inspected duplicate utility candidates: `formatUSDC`, `calculatePercentageChange`, `formatPercentage`.
- Re-ran verification after cleanup: lint, tests, typecheck, build, Foundry fmt/build/test.

## What Was Already Completed Before This Resume (verified in working tree)
- Compatibility re-export shims removed (deleted files): `src/lib/auth/{action-state,guards,rate-limit,roles,route-access,validation}.ts`, `src/lib/supabase/{client,server}.ts`, `src/lib/admin/{actions,data}.ts`, `src/lib/wallet/{provider,service}.ts`.
- Imports migrated from old shim paths to authoritative aliases (`@shared/*`, `@backend/*`, `@frontend/*`) in app/auth/admin/api/components/middleware/backend modules/tests (see git diff).
- `jest.config.ts` and `tsconfig.json` cleaned to remove old shim-specific path mappings and keep authoritative aliases.
- Duplicate utility consolidation started: `src/lib/demo-fixtures.ts` re-exports `formatUSDC` from `src/lib/utils.ts`; `src/lib/price-oracle.ts` imports/re-exports `calculatePercentageChange` from `src/lib/utils.ts`.

## Findings

### 1) Compatibility shims (removed)
| Old shim (removed) | Authoritative module retained | Evidence |
|---|---|---|
| `src/lib/auth/validation.ts` | `shared/auth/validation.ts` | file deleted in diff; imports migrated |
| `src/lib/auth/action-state.ts` | `shared/auth/action-state.ts` | deleted; imports migrated |
| `src/lib/auth/roles.ts` | `shared/auth/roles.ts` | deleted; imports migrated |
| `src/lib/auth/route-access.ts` | `shared/auth/route-access.ts` | deleted; imports migrated |
| `src/lib/auth/guards.ts` | `backend/auth/guards.ts` | deleted; imports migrated |
| `src/lib/auth/rate-limit.ts` | `backend/auth/rate-limit.ts` | deleted; imports migrated |
| `src/lib/supabase/server.ts` | `backend/supabase/server.ts` | deleted; imports migrated |
| `src/lib/supabase/client.ts` | `frontend/lib/supabase/client.ts` | deleted; imports migrated |
| `src/lib/admin/actions.ts` | `backend/admin/actions.ts` | deleted; imports migrated |
| `src/lib/admin/data.ts` | `backend/admin/data.ts` | deleted; imports migrated |
| `src/lib/wallet/provider.ts` | `backend/wallet/provider.ts` | deleted; imports migrated |
| `src/lib/wallet/service.ts` | `backend/wallet/service.ts` | deleted; imports migrated |

Stale-import check (post-cleanup): no `from '@/lib/auth/*'`, `from '@/lib/admin/*'`, `from '@/lib/wallet/*'`, `from '@/lib/supabase/server'`, `from '@/lib/supabase/client'`, or `from '@/lib/supabase'` matches in `src/ backend/ shared/ frontend/`.

### 2) `src/lib/supabase.ts` (retained, not a duplicate implementation)
- Inspected: it now only re-exports `getSupabaseBrowserClient` from `@frontend/lib/supabase/client` and documents preferred explicit modules.
- No old implementation remains inside it; it contains no Supabase client logic.
- No imports to `@/lib/supabase` were found in source.
- Decision: **retain as a small backwards-compatible browser-client barrel** (explicitly documented). It does not create a second authoritative implementation and does not expose server-only code. Removing it is also safe (no current imports) but was not necessary.

### 3) Duplicate utility consolidation (resolved)
| Utility | Authoritative location | Duplicate/compat handling | Notes |
|---|---|---|---|
| `formatUSDC` | `src/lib/utils.ts` | `src/lib/demo-fixtures.ts` now re-exports `formatUSDC` from `./utils` | Single implementation; demo fixtures keep import convenience. |
| `calculatePercentageChange` | `src/lib/utils.ts` | `src/lib/price-oracle.ts` imports and re-exports from `./utils` | Single implementation; price-oracle keeps local API used by its own scoring functions. |
| `formatPercentage` | `src/lib/demo-fixtures.ts` | No duplicate found | Only defined in demo fixtures; not consolidated. |

### 4) Boundary check (verified by inspection)
- `frontend/lib/supabase/client.ts` contains browser client only (`@supabase/ssr` browser client, anon key) — no service-role/admin secrets.
- `backend/supabase/server.ts` contains server/service-role clients and is marked server-only; imports found only in server-side modules (`backend/*`, `src/app/*` server routes/actions/pages, `src/middleware.ts` uses anon server client via backend path).
- `backend/admin/*` uses service-role client and is imported only by server-side admin pages/actions.
- `backend/wallet/*` server-only wallet logic; no client component imports found.
- Client components importing Supabase use `@frontend/lib/supabase/client` (`src/components/account-nav.tsx`, `account-settings.tsx`, `auth/login-form.tsx`, `auth/mfa-settings.tsx`).
- No `SUPABASE_SERVICE_ROLE_KEY` / `PRIVY_APP_SECRET` usage found in `src/components` or other client-marked UI modules.

### 5) Items intentionally not changed
- `src/app/*` route tree kept (Next.js App Router requirement).
- `src/lib/*` domain utilities (`squad-validation.ts`, `price-oracle.ts` domain scoring, `demo-fixtures.ts`, `wagmi.ts`, `config.ts`) kept in place to minimize regression risk.
- `contracts/` unchanged.
- No gameplay, schema, migrations, wallet/payment behavior, or env secret changes.

## Remaining structural follow-ups (non-blocking, not performed)
- Consider moving remaining server-safe domain utilities from `src/lib/` into clearer `backend/` or `shared/` ownership only when ownership is unambiguous and imports/tests are migrated safely.
- Consider removing `src/lib/supabase.ts` only after confirming no external/local scripts depend on it; currently harmless.
- `npm audit` reports vulnerabilities in dependency tree (see `docs/DEPENDENCY_SECURITY_AUDIT.md`); not a code-duplication issue.
