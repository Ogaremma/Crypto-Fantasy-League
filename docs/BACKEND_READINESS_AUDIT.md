# Backend Readiness Audit

## Scope
- Audit/documentation only. No schema changes, no migrations applied, no code implementation, no deployment.
- Goal: determine how close the project is to a real backend for the first non-payment milestone.
- First real backend milestone (target): `Register → Verify email → Complete profile → Build squad → Validate squad on server → Save squad in Supabase → Retrieve saved squad → Display it on the dashboard`.

## Executive Verdict
- **Auth/profile foundation:** partially real (Supabase Auth + server actions + middleware + profile/onboarding tables exist), but not end-to-end verified in this session.
- **Squad persistence milestone:** **not ready**. The core build/save/load squad path is demo/localStorage-only and has no server-side persistence, no squad API/action, and no ownership-bound read path from Supabase.
- **Database readiness for squads:** partially present but mismatched/risky. `squads`/`squad_coins` tables and RLS exist, but RLS/policies are internally inconsistent with the current schema and product flow.
- **Gameplay/payment backend:** not ready (by design). Competitions/entries/leaderboard/pricing/settlement/contracts remain demo or unresolved.

## Actual User Journey Trace (Current Code)

| Step | Current user-visible path | Actual implementation (files) | Data store / action | Demo vs Real | Security/ownership checks | Gaps / blockers |
|---|---|---|---|---|---|---|
| 1. Register | `/signup` form (`SignupForm`) | `src/app/(auth)/signup/page.tsx`, `src/components/auth/signup-form.tsx`, `src/app/(auth)/actions.ts` (`signUpAction`) | Supabase Auth `signUp`; profile row created by DB trigger `handle_new_user` (`supabase/migrations/20241204000000_auth_profiles_roles_wallets.sql`) | Real when Supabase configured; blocked with explicit message when not configured | Zod validation, in-memory rate limit, Turnstile server check/pass-through, safe redirect to `/verify-email` | Not E2E verified with real Supabase/Turnstile/email delivery. Rate limit is in-memory only. |
| 2. Verify email | `/verify-email` + email link | `src/app/(auth)/verify-email/page.tsx`, `src/components/auth/verify-email-form.tsx`, `src/app/(auth)/actions.ts` (`resendVerificationAction`), `src/app/auth/confirm/route.ts` | Supabase OTP verification (`verifyOtp`) and resend (`auth.resend`) | Real when Supabase configured | `token_hash` + `type` required; sanitized `next` path; resend rate-limited; no account-existence leak in resend | Depends on Supabase email template/redirect config. Not E2E verified. |
| 3. Complete profile / onboarding | `/onboarding` | `src/app/(auth)/onboarding/page.tsx`, `src/components/auth/onboarding-form.tsx`, `src/app/(auth)/actions.ts` (`completeOnboardingAction`), `src/app/api/username/available/route.ts` | Supabase `profiles` update (`username`, `display_name`, `onboarding_completed`) + RPC `is_username_available` | Real when Supabase configured | Requires authenticated user; Zod validation; username availability RPC; DB uniqueness + format/reserved-name checks/triggers | Not E2E verified. No separate server-side "profile complete" audit beyond DB state. |
| 4. Build squad | `/build-squad` | `src/app/build-squad/page.tsx`, `src/lib/squad-validation.ts`, `src/lib/demo-fixtures.ts` | Local React state + `localStorage` key `demo-squad`; coin catalog from `DEMO_COINS` | **Demo/local only** | Client-side validation only (`validateSquad`); no auth required by page; no server action/API | No server-side validation. No persistence. Uses demo coin IDs/prices (includes `rwa-placeholder`). |
| 5. Validate squad on server | (none) | `src/lib/squad-validation.ts` exists but is only imported by client pages | None | **Missing** | None on server | Required milestone step is absent. Client validation can be bypassed/never runs on save. |
| 6. Save squad in Supabase | (none) | No squad save action/route found (`src/app/api` only has username/wallet provision) | None | **Missing** | None | No ownership-bound insert/update transaction for `squads` + `squad_coins`. |
| 7. Retrieve saved squad | Dashboard/build-squad read local browser storage | `src/app/dashboard/page.tsx`, `src/app/build-squad/page.tsx` (`localStorage.getItem('demo-squad')`) | Browser localStorage | **Demo/local only** | No user scoping beyond same browser; no auth/ownership check | Different device/session/user cannot retrieve. No server source of truth. |
| 8. Display it on dashboard | `/dashboard` "Your Squad" card | `src/app/dashboard/page.tsx`, `src/lib/demo-fixtures.ts` (coin metadata), `src/lib/squad-validation.ts` (`isSquadComplete`) | LocalStorage + demo coin catalog | **Demo/local only** | Dashboard is in protected path list, but page itself does not call `requireOnboardedProfile()` | UI can render demo/local state; not DB-backed. Middleware protects path when Supabase configured, but data source is still local. |

## Auth / Access-Control Trace (Supporting)

| Area | Files | What works now | Gaps |
|---|---|---|---|
| Session refresh + route protection | `src/middleware.ts`, `src/lib/auth/route-access.ts` | When Supabase configured: refreshes session, redirects unauthenticated protected routes to `/login?next=...`, enforces email-confirmed path, blocks inactive profiles, enforces MFA AAL2 challenge, redirects logged-in users away from auth pages | If Supabase is not configured, middleware allows app routes through (demo mode) while admin layout still fails closed. |
| Server-side guards | `src/lib/auth/guards.ts` | `requireUser/Profile/OnboardedProfile/AdminProfile` exist for server components/actions | Not consistently used by dashboard/build-squad/entries/leaderboard/settings pages (many are client components using demo/local data). |
| Auth callback safety | `src/app/auth/callback/route.ts`, `src/app/auth/confirm/route.ts`, `src/lib/auth/validation.ts` | `next` path sanitized (`sanitizeNextPath`) to prevent open redirects; token/code presence checked | Real provider/config errors only visible as generic redirects. |
| Username availability | `src/app/api/username/available/route.ts`, SQL RPC `is_username_available` | Rate-limited endpoint; demo-mode response; RPC checks format/reserved/uniqueness | In-memory rate limit; no shared store across instances. |
| Wallet provisioning | `src/app/api/wallet/provision/route.ts`, `src/lib/wallet/*` | Auth required; returns not-configured/integration-pending; idempotent wallet record creation only | Not real wallet provisioning; no Privy server exchange. Correctly avoids fake addresses. |

## Database Readiness Audit

### Tables / Migrations Relevant to First Milestone

| Table / object | Migration | Ready for milestone? | Assessment |
|---|---:|---|---|
| `profiles` | 0000, 0001, 0004 | **Mostly yes** | Bound to `auth.users.id` (0004), has username/display_name/onboarding/role/status fields, uniqueness + reserved-name checks, RLS for own-row select/update. Good base for auth/profile milestone. |
| `coins` | 0000, 0001, 0002 | **Partial** | Catalog exists and seeded (9 coins, FP NULL, inactive). RLS allows public read only when `is_active = TRUE` (0001). Server-side validation cannot read inactive/unpriced production coins via anon/auth client unless using service role or policy is redesigned. |
| `squads` | 0000, 0001 | **Partial / risky** | Has needed columns (`user_id`, `competition_id`, `captain_coin_id`, `total_fp`, `is_snapshot`) but missing constraints for single active draft squad invariant and no uniqueness for "current squad" per user. RLS exists but is not aligned with first-milestone flow. |
| `squad_coins` | 0000, 0001 | **Partial / risky** | Has one-row-per-category and one-row-per-coin-per-squad uniqueness (`UNIQUE(squad_id, category)`, `UNIQUE(squad_id, coin_id)`). Missing explicit "exactly 5 rows / captain present" enforcement at DB level. RLS blocks null-competition squad writes. |
| `competitions` | 0000, 0001, 0005 | Not needed for first milestone | Publish/pause/admin fields exist, but product rules/prize/cancel/settlement lifecycle unresolved. |
| `entries` | 0000, 0001 | Not needed for first milestone | Schema exists; no user insert policy (service-role only), which is fine for a future controlled entry flow. |
| `price_snapshots` | 0000, 0001 | Not needed for first milestone | Table exists; no real capture/failure policy wired. |
| `wallet_accounts` / `admin_audit_logs` | 0004 | Not needed for first milestone | Present; wallet is explicitly not configured for real provisioning. |

### RLS / Constraint Findings (Important)

1. **`squad_coins` RLS is incompatible with "save squad before competition" (the first milestone).**
   - `squad_coins` SELECT policy (0001) requires `EXISTS (SELECT 1 FROM squads s WHERE ... s.user_id = auth.uid())`.
   - `squad_coins` ALL (manage) policy (0001) requires `JOIN competitions c ON c.id = s.competition_id` and checks `c.registration_closes_at` / `c.status`.
   - For a squad with `competition_id IS NULL` (natural pre-competition draft/save shape), the `JOIN competitions` yields no row, so inserts/updates/deletes on `squad_coins` are denied under RLS.
   - Result: current RLS blocks the likely first-milestone persistence model.

2. **`squads` RLS is inconsistent across operations and can create orphan/incomplete data risk.**
   - INSERT policy only checks `auth.uid() = user_id` (0001).
   - UPDATE policy allows updates when `competition_id IS NULL` or competition is open/upcoming (0001).
   - SELECT policy allows viewing own squads (0001).
   - Because `squad_coins` cannot be inserted for `competition_id IS NULL` under current policy, a client could insert a `squads` row and fail to insert `squad_coins`, leaving partial state unless a server-side transaction/RPC is used.

3. **No DB-level invariant for "exactly one active draft squad" or "exactly 5 coins incl. captain".**
   - `squads` has no unique constraint like `(user_id) WHERE competition_id IS NULL AND is_snapshot = FALSE`.
   - `squad_coins` enforces category/coin uniqueness per squad, but not "all 5 categories present" or "captain row exists and matches squads.captain_coin_id".
   - Captain consistency is split across `squads.captain_coin_id` and `squad_coins.is_captain`; no constraint ties them together.

4. **`coins` read policy blocks inactive-catalog reads for normal clients.**
   - Policy allows `SELECT` only when `is_active = TRUE` (0001).
   - Seeded production coins are inactive with NULL FP (0002), which is correct for gameplay safety but means the app cannot build a real DB-backed coin picker from normal client reads yet.
   - For server-side validation/save, service-role reads are possible, but that must be deliberate and carefully scoped.

5. **Profile RLS/privilege hardening is decent for milestone 1.**
   - `profiles` are bound to `auth.users` and protected by trigger against role/status/id/financial-field tampering by client roles (0004).
   - Public profile exposure is via `get_public_profile` RPC (safe columns only).
   - `profiles` SELECT policy is own-row only; no public table read.

6. **Schema/type drift risk.**
   - `src/types/database.ts` is manually maintained and can drift from SQL.
   - App domain type `src/types/index.ts` includes demo-oriented shapes not fully aligned to DB naming.

## Demo / Local-Only / Placeholder Inventory (Backend-Relevant)

| Area | Status | Evidence |
|---|---|---|
| Squad builder/save/load | Demo/local-only | `src/app/build-squad/page.tsx`, `src/app/dashboard/page.tsx` use `localStorage` (`demo-squad`) |
| Coin catalog used by gameplay UI | Demo/local-only | `src/lib/demo-fixtures.ts` (`DEMO_COINS`, includes `rwa-placeholder` FP 160 active) |
| Competitions list/detail | Demo/local-only | `src/app/competitions/*` uses `DEMO_COMPETITIONS` |
| Entries | Demo/local-only | `src/app/entries/page.tsx` hardcoded `demoEntries` + localStorage |
| Leaderboard | Demo/local-only | `src/app/leaderboard/page.tsx` uses `DEMO_LEADERBOARD` |
| Dashboard stats/wallet balance | Demo/local-only | `src/app/dashboard/page.tsx` uses `DEMO_USER` |
| Settings profile/notifications | Demo/local-only | `src/app/settings/page.tsx` local state/localStorage; not persisted to Supabase |
| Admin competition data/actions | Real DB-backed path exists (service role) | `src/lib/admin/data.ts`, `src/lib/admin/actions.ts`, `/admin/*` pages; requires service-role env and real Supabase |
| Wallet provisioning | Placeholder/integration pending | `src/app/api/wallet/provision/route.ts`, `src/lib/wallet/provider.ts` |
| Price oracle / scoring runtime | Helper code only, not wired | `src/lib/price-oracle.ts` unused by app routes; no snapshots/job/settlement flow |
| Smart contract | Prototype only | `contracts/src/CompetitionManager.sol` lacks custody/payout/refund/access-control safety |

## Missing Pieces for the First Real Backend Milestone

### Must build (milestone scope)
- Server-side squad persistence endpoint/action (authenticated, onboarded user only).
- Server-side squad validation using DB coin data (or a trusted server-side catalog source), not client-only/demo data.
- Transactional save semantics for `squads` + `squad_coins` (all-or-nothing).
- Read/load path for the current user's saved squad from Supabase (server-side) and dashboard rendering from that data.
- Clear "current squad" model (e.g. one active draft squad per user) with overwrite/update behavior.
- RLS/policy repair or RPC-based write path that supports `competition_id IS NULL` draft squads safely.

### Must fix before relying on DB squad persistence
- `squad_coins` RLS policy that blocks null-competition squad coin writes.
- Captain consistency invariant (`squads.captain_coin_id` matches exactly one `squad_coins.is_captain=true` row in same squad).
- Enforce "exactly 5 categories/rows" at save time (DB constraint/trigger or transactional validation).
- Decide whether coin reads for squad building come from active DB coins only (requires approved FP prices + activation) or server-only service-role reads with explicit non-production/demo labeling.

### Explicitly out of scope (do not implement now)
- Payments/USDC deposits/withdrawals
- Wallet custody/provisioning/provider integration
- Competition entry/payment confirmation
- Smart contract integration/custody/settlement
- Prize distribution, cancellation/refunds, tie handling automation

## Gameplay / Product Blockers (Must Not Be Invented)

These block real gameplay/competition backend beyond the first squad-persistence milestone:
- **2nd RWA coin not selected** (seed comment + business rules; only ONDO seeded).
- **No production FP prices approved** (all seeded coins `fp_price = NULL`, `is_active = FALSE`).
- **Entry fee rules / pricing per competition tier** not fully product-approved for live money competitions.
- **General prize distribution formula** (only high-level 5% fee / top 50% mentioned; not a concrete payout formula).
- **Tie handling** not defined.
- **Minimum participant count** not defined.
- **Cancellation/refund rules** not defined.
- **Price data provider/failure-handling policy** not finalized (CoinGecko helper exists, but no freshness/fallback/override workflow).

Policy constraints to preserve:
- Keep the 9 existing production coins inactive while FP prices are NULL.
- Do not activate RWA2 placeholders.

## Security / Integrity Notes

- Good foundations: server-side Zod validation for auth, safe `next` redirects, Supabase server client usage, middleware session refresh + route gating, profile role/status protection trigger, admin service-role boundary.
- Main security gap for next milestone: **no server-authoritative squad validation/persistence**. Current squad state is client-controlled localStorage.
- `src/lib/auth/rate-limit.ts` is in-memory (not durable/distributed). Acceptable as a small guard, not strong abuse protection.
- `src/app/api/wallet/provision/route.ts` correctly avoids fake wallet creation but is not a real provisioning flow.
- Contracts are not safe for real funds/custody/settlement (no ERC20 transfer/custody, no access control, no refund/cancel/settlement safeguards).

## Recommended Implementation Order (First Real Backend Milestone)

1. **Define the persistence shape (no money):** one current draft squad per user (`competition_id = NULL`, `is_snapshot = false`) with replace/update semantics.
2. **Fix DB/RLS for that shape:** adjust squad/squad_coins policies (or use a security-definer RPC) so authenticated users can save/read their own draft squad atomically; keep admin/service-role overrides.
3. **Add server-side squad save action/route:** require onboarded profile; load coin catalog server-side; validate with `validateSquad`; persist in transaction/RPC.
4. **Add server-side squad read path:** server component/helper returns current user's saved squad + coin metadata; dashboard/build-squad hydrate from DB, not localStorage.
5. **Keep demo mode explicit:** if Supabase is not configured, show a clear demo-state banner/fallback; never pretend DB persistence happened.
6. **Add tests:** unit/integration for validation + save/load ownership + RLS behavior (unauthenticated/other-user/captain mismatch/duplicate category/budget overrun).
7. **Only after squad persistence is stable:** tackle competition-entry flow and unresolved gameplay/economics decisions.

## Verification Performed in This Audit
- Static code inspection of routes, actions, middleware, guards, validation, Supabase clients, migrations, and contract/tests.
- No migrations applied.
- No Supabase project connected/queried.
- No runtime E2E auth flow executed against real Supabase/Turnstile/email.

