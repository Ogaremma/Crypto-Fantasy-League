# Proposed PR: recover five-tier application and integrate Base Sepolia local phases

## Summary

- Preserve PR #14: five coins, one per tier, fixed 500-point budget, all coins score,
  2× captain, immutable salary/tier snapshots and competition price locks.
- Integrate existing custodial USDC ledger, admin funding, winner modes/prize credit,
  transaction intents, local Anvil worker and local-only control plane.
- Centralize CoinGecko market snapshots, deduplicate requests, bound upstream and
  Supabase requests, and fail safely on missing schema or stale/incomplete boards.
- Preserve guest-first exploration/restoration, real data dashboard, notifications,
  settings and help; correct remaining legacy copy and hydration mismatch.
- Require exact ranked amounts, preserve approval history and seal the batch before settlement.
- Confirm each paid receipt against the linked competition, ready wallet, locked squad and
  reserved stake. Commit the entry and its journal in one database transaction.
- Bind the withdrawal transaction hash before broadcast and preserve the reservation during recovery.
- Add reproducible local SQL, backend winner and Chromium application verification.

## Verification

- `node scripts/recovery-fresh-db-migration-order.mjs --isolated` applied 24 recorded
  migrations and ten pending files in order. All three SQL suites passed on the
  disposable local database. The two PR #14 migrations need the harmonization migration.
- SQL tests: five-tier validation/save/join/leave, immutable snapshots, both draft reset
  policies, notifications, price locks, withdrawal reserve/release, balanced USDC
  journals, 5% combined-gross accounting/full refunds, worker leases and auth denial.
- Exactly-once prize-credit SQL test: replay, retry, wrong-user/underpayment and RLS.
- Backend scorer integration: actual scores 60/48/36/24, five persisted breakdowns,
  captain 2x, retry exactly-once Performance Points.
- The new `20261213000011_confirm_paid_entry.sql` migration was applied locally.
  A forced entry update failure rolled back the stake transfer and a retry succeeded.
  Local scoring wrote zero scores while the fourth receipt was pending. Verification after
  competition completion succeeded for that on-time entry. Scoring also refused an invalid
  closing snapshot, retried after correction and skipped replay.
  Settlement rejected automatic payouts, stale funding and replacement after sealing.
- A separate administrator approved 31.000001 and 25.999999 USDC in Chromium after
  the Anvil funding receipt. Both allocations and the audited hash matched the sealed
  settlement. Each claim credited the correct balance once across duplicate receipts.
- The paid Anvil fixture verified four 10 USDC deposits and stakes plus 20 USDC from a
  separate operator. The fee recipient received 3 USDC. The second winner withdrew the
  full 25.999999 USDC prize after browser approval. The escrow ended at zero and all
  17 journals balanced. The backend-only variant withdrew 24.999999 USDC. The free
  regression passed with three balanced journals. Cleanup restored both shared balances.
- The script seeded participant identities, locked squads, pending entries and prices,
  advanced competition status and supplied the MFA flag. Anvil sent the withdrawal from
  the winner's local account. The hosted paid join and signing flow remain unverified.
- Phase 3 and 4 real local Anvil smoke tests passed with process-only local credentials.
- Browser (production build): 28 checks including a real Cloudflare Turnstile token,
  guest/restoration/save/join/leave, notifications, settings, authorization denial,
  every admin page, the complete admin create/edit/publish/pause/resume/cancel
  workflow with six audit rows, and logout cookie invalidation.
- Auth gate (local mail-capable stack): 14/14 including captcha enforcement, email
  OTP, refresh-replay invalidation, password reset round trip and TOTP aal2.
- Custodial USDC ledger E2E on local Postgres + Anvil: 14/14 (deposit, withdrawal,
  escrow reconciliation).
- The treasury Worker passed 25 unit tests and 15 Anvil checks covering 12 confirmations,
  reserved funds, lost broadcast and ledger responses, and exactly-once finalization.
- Base Sepolia contract configuration verified using read-only calls only.
- Unit/build/browser result details and outstanding gates are recorded in
  `docs/RECOVERY_RELEASE_VERIFICATION.md`.

## Known ordering hazard

`20261211000000_five_tier_team_structure.sql` replaces `join_competition` without the
draft-reset, persistence and entry-notification logic that lives in
`migrations_pending/20261212000008_harmonize_five_tier_and_platform.sql`. Applying
the applied-directory migrations alone regresses join behavior; the harmonization
migration must be approved and applied with them and recorded in migration history.

## Outstanding release gates

Scheduled live scoring needs one reconciled cycle; Vercel Preview currently has zero
environment variables and the Production escrow/watcher/mainnet values could not be
confirmed read-only; approved migration application and controlled promotion remain.
The ranked example pays 100 USDC from a 95 USDC pool. Exact payouts and ties at paid ranks
need product decisions. Pending receipts must be reconciled before scoring.
The next step is to agree on participant custody, consent, gas and withdrawal backing.
Receive-only xpub addresses cannot sign entries or claims. Verify the approved flow with
separate operator and treasury responsibilities on the existing Base Sepolia deployment.

## Operational boundaries

No real-network transactions or repeated escrow deployment. No Mainnet, hosted paid
entries, real-network withdrawal signing, external wallet provider or hosted Worker
deployment. The treasury signer exists and is Anvil-proven but ships disabled and
undeployed. Database constraints (chain 84532, confirmations >= 12) are enforced in
migration sources; local smokes align to them. Production signing is Phase 5 work
requiring operator keys, deployed secrets, monitoring and independent security
review; no paid subscriptions have been activated.
