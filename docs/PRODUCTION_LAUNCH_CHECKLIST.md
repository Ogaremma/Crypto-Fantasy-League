# Production Launch Checklist

## Stage 1: Free Public MVP Launch (Current Target — Ready After Next Code Deploy)
- [x] Supabase Auth (email/password, 6-digit OTP, Google OAuth, reset password, MFA) verified.
- [x] Migrations `20241203000000` through `20261209000001` applied to production Supabase.
- [x] Founding Super Admins (`899067cc-69f8-4ab8-9918-6cb2ba001e70` & `5fa023fb-b7e8-4063-af45-ce9d871a38d4`) active & trigger-protected.
- [x] Zero demo/fake data on `/dashboard`, `/entries`, `/wallet`, `/competitions`, `/leaderboard`.
- [x] `mcap_log_v2` live catalogue pricing verified (BTC ~231–232 FP under 700 FP budget).
- [x] Paid competitions, Base Mainnet, and automated withdrawals strictly disabled.
- [ ] Run `node supabase/scripts/refresh_coin_fp_prices.mjs` from secure server env with `SUPABASE_SERVICE_ROLE_KEY` to sync stored `coins.fp_price` rows to `mcap_log_v2`.
- [ ] Deploy latest local MVP polish commit (middleware `/wallet` protection, `/help`, server-side market cache, `/admin/financials` signer status).
- [ ] Create and publish the first free **Weekly Competition** in `/admin/competitions`.
- [ ] Verify end-to-end browser sign-in as `@Web3Launcher` / `@wisdom` and a regular test user.

## Stage 2: Base Sepolia Paid Testnet Launch (Requires Separate Approval & External Infra)
- [ ] Complete independent external smart contract audit of `contracts/src/CompetitionEscrow.sol`.
- [ ] Provision isolated KMS/HSM/MPC signing worker (AWS KMS / GCP KMS / Turnkey) + dedicated Base Sepolia RPC (Alchemy/Infura).
- [ ] Deploy `CompetitionEscrow.sol` on Base Sepolia (`84532`) with multisig Super Admin and verify on BaseScan Sepolia.
- [ ] Review & apply `supabase/migrations_pending/20261209000002_base_sepolia_custodial_usdc.sql`.
- [ ] Run full Base Sepolia testnet deposit → entry → lock → score → settle → claim → withdrawal → reconciliation dry run.

## Stage 3: Base Mainnet Real-Money Launch (Out of Scope for MVP)
- [ ] Legal/regulatory compliance review for custodial USDC & fantasy contests.
- [ ] Independent full-stack & smart-contract penetration test + bug bounty.
- [ ] HSM custody, automated solvency circuit breakers, and incident-response runbook.
