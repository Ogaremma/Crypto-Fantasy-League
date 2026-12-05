# Development Setup

## Prerequisites
- Node.js >= 20
- npm
- Foundry (`forge`) for `contracts/`

## Install
```bash
npm install
```

## Environment
- Copy `.env.example` to `.env.local` for local config. Do not commit `.env.local`.
- Supabase/Auth features require real Supabase env values. Without them, app runs in demo/local-safe mode for some flows.
- Never use `NEXT_PUBLIC_` for server secrets (e.g. `SUPABASE_SERVICE_ROLE_KEY`, `PRIVY_APP_SECRET`).

## Run / Verify (app)
```bash
npm run lint
npx tsc --noEmit
npm test -- --runInBand
npm run build
npm run dev   # stop server after use
```

## Run / Verify (contracts)
```bash
cd contracts
forge fmt --check
forge build
forge test -vvv
```

## Where to put new code
- **New page/route:** `src/app/<route>/page.tsx` (keep Next.js App Router conventions).
- **New UI component:** `src/components/...` (client-safe only; `"use client"` when needed).
- **New browser-only client helper:** `frontend/` (only if truly browser-only; e.g. Supabase browser client). Do not put secrets/service-role logic here.
- **New backend/server business logic:** `backend/<domain>/...` (server-only; no client imports).
- **New API endpoint:** `src/app/api/<name>/route.ts` (thin handler) + call `backend/*`/server-safe libs.
- **New server action:** co-locate in `src/app/(...)/actions.ts` or appropriate server action file; keep privileged logic in `backend/*`.
- **New DB migration:** `supabase/migrations/<timestamp>_name.sql` (do not apply unless explicitly requested).
- **New shared type/schema/rule:** `shared/types/*` or `shared/auth/*` (must be safe for both runtimes).
- **New smart contract:** `contracts/src/*.sol`.
- **New smart contract test:** `contracts/test/*.t.sol`.

## Import guidance
- Prefer authoritative aliases: `@backend/*`, `@shared/*`, `@frontend/*`.
- `@/*` remains for existing `src/*` app code.
- Do not import `backend/*` service-role/admin modules into client components.
- Use `@frontend/lib/supabase/client` in client components; use `@backend/supabase/server` in server components/actions/route handlers.

## Notes
- `contracts/lib/` is gitignored (local Foundry deps like `forge-std` may be installed locally).
- `src/lib/supabase.ts` is a small browser-only compatibility barrel; prefer explicit `@frontend/lib/supabase/client`.
- Do not apply migrations, deploy contracts, or perform real-money/mainnet actions without explicit approval.
- Dependency security status and unresolved audit items: see `docs/DEPENDENCY_SECURITY_AUDIT.md`.
