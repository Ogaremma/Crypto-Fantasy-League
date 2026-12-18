# Security Review Summary

## 1. Authentication, Session & Route Security
- Supabase Auth handles password hashing, OTP verification, Google OAuth, password reset, and TOTP MFA.
- Protected paths (`/dashboard`, `/build-squad`, `/entries`, `/wallet`, `/settings`, `/onboarding`, `/admin`, `/mfa-challenge`) are enforced in `src/middleware.ts` (`shared/auth/route-access.ts`) **and** verified server-side in pages/actions.
- `/api/admin/users/search` requires an active `admin` or `super_admin` session, returns `401`/`403` to unauthorized callers, never returns emails, and returns short-lived HMAC-signed opaque `selectionToken`s bound to the requesting admin (no raw account UUIDs in JSON).

## 2. Role Hierarchy & Founding Super Admin Immutability
- 4-tier hierarchy (`super_admin > admin > moderator > user`) enforced in both TypeScript (`src/lib/admin-auth.ts`) and PostgreSQL (`public.manage_user_role`, `public.manage_user_status`).
- Founding Super Admins (`899067cc-69f8-4ab8-9918-6cb2ba001e70`, `5fa023fb-b7e8-4063-af45-ce9d871a38d4`) are protected by `trg_protect_founding_super_admins` (`BEFORE UPDATE OR DELETE ON public.profiles`), blocking demotion, suspension, or deletion even by other Super Admins or `service_role`.
- Global advisory lock (`role_change:global`) prevents concurrent last-super-admin demotion races.
- All privileged mutations write atomic `admin_audit_logs` records.

## 3. Ledger & Game-Engine Integrity
- **FP Ledger (`fp_wallets`, `fp_ledger`):** Append-only trigger (`prevent_fp_ledger_mutation`), `balance >= 0` CHECK constraints, dual advisory locks (`fp_wallet:<uid>`, `fp_idemp:<key>`), idempotency keys, service-role-only mutation RPCs.
- **Competition Snapshots:** Immutable via `trg_prevent_competition_squad_mutation` / `trg_prevent_competition_squad_coin_mutation`; blind draft privacy enforced via RLS and `redactBlindDraftEntries`.
- **Custodial USDC Ledger (`20261209000002`, pending):** Balanced double-entry journal lines, append-only triggers, `(chain_id, tx_hash, log_index)` deposit replay protection, `confirmations >= 12`, MFA-gated withdrawals, and `ProductionFailClosedSigner` failing closed without external KMS/HSM custody.

## 4. Smart Contract Security (`CompetitionEscrow.sol`)
- Uses OpenZeppelin v5.1.0 `SafeERC20`, `AccessControl`, `ReentrancyGuard`, and `Pausable`.
- No arbitrary admin withdrawal/sweep function, no ETH/USDC mixing, 0% deposit fee, 5% fee on combined gross competition funding (participant entries + admin contributions, including admin-funded free-to-play competitions), immutable `resultHash` commitment, on-chain top-50% winner cap with verified cutoff tie equality, deterministic rounding-dust handling (0 stranded funds), and 100% cancellation refunds for both participants and admins (0% fee retained).
- **Audit caveat:** Passing Foundry tests (`15/15`, including reentrancy and 256 fuzz runs) does **NOT** replace an independent external smart contract audit prior to deploying with real funds.
