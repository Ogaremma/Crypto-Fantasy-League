# Recovery release verification — Base Sepolia application test

## Release decision

**Release blocked.** A complete paid competition through withdrawal has not run on Base Sepolia.
The application, contract, worker, Auth (captcha +
email OTP + password reset + TOTP MFA) and custodial USDC evidence below is green
against local Docker Supabase and isolated Anvil. The hosted treasury signer worker
is implemented and verified against Anvil, but it is deliberately disabled
(`TREASURY_WORKER_ENABLED=false`) and has never broadcast a Base Sepolia transaction.
Real execution requires approved participant custody and operational escrow and treasury signing.

**Next release action** — Agree on who controls the USDC after a prize claim and who can
authorize a withdrawal. Record the participant wallet provider, public signing references,
consent and MFA flow, gas policy and separate operator and treasury responsibilities.
If funds stay with the participant, the participant must authorize the outgoing transfer.
A treasury payout requires independently reconciled backing. Counting the same prize in both
places would allow two withdrawals. Keep paid joins disabled until the approved path can be
exercised on the existing Base Sepolia escrow.

### Ranked approval and reconciliation update

The calculator shows gross funding, fee, net pool and paid places. The regression fixture preserves
10 entries of 10 USDC and payouts of 28, 24, 20, 15 and 13. Fifth place earns 3 USDC profit.
The payouts total 100 USDC, exceeding the 95 USDC available by 5 USDC. Settlement rejects
the example unchanged. The product owner needs to specify the five net amounts if the 5% fee
stands. No generalized ranking formula has been approved.

The application accepts exact decreasing amounts in finalized rank order, using the existing
winner count of `max(1, floor(N / 2))`. Ties affecting a paid place block approval pending a rule.
Each version captures the ranked field, wallets, entries, funding evidence and approval identity.
Preparing a linked settlement seals the batch and result hash. Changed funding, missing approvals,
automatic payouts, and subsequent replacements fail. Admin notes and history are private.

### Paid competition on local Anvil and Docker Supabase

Four participants each received a verified 10 USDC deposit and reserved the full amount.
The service matched each confirmed `CompetitionEntered` receipt to the linked competition,
ready wallet, locked squad UUID and reservation. Both backend confirmation paths returned
the same journal for each entry. `confirm_verified_paid_entry` writes the stake transfer and
entry status together. SQL tests rejected a missing reservation, incorrect wallet, squad,
stake and conflicting hash. A forced entry write failure rolled back the journal and escrow
record. A retry succeeded with the original reservation after registration closed.

The contract enforces the entry window. In the paid Anvil run, all four participants entered
on time. Verification of the fourth receipt was delayed until the competition ended. Scoring
returned a retryable failure with zero scores while the entry was pending. After completion,
first confirmation requires an existing reservation and no scores, approval batch or settlement.
The last receipt confirmed and all four participants were included on retry. The scorer also
rejects a truncated entry list so a partial query cannot produce the final ranking.

The scheduled scoring function rejected a bad closing snapshot, retried after correction and
skipped replay. Scores were 60, 48, 36 and 24. A separate administrator used Chromium to
replace the initial approval. The stored amounts, audit hash, sealed settlement hash and
individual allocation events matched. Replaying each claim credited the prize once. The
deposit verifier rejected both escrow payouts as ordinary deposits.

| Paid Chromium run | USDC |
|---|---:|
| Four stakes plus separate operator funding | 40 + 20 = 60 |
| Fee transferred to the configured recipient | 3 |
| Prize pool after fee | 57 |
| First prize retained in the winner's wallet and available ledger balance | 31.000001 |
| Second prize transferred in full to the withdrawal destination | 25.999999 |
| Second winner's remaining wallet and available balance | 0 |
| Escrow and both competition ledger pools after claims | 0 |

The withdrawal receipt matched sender, recipient and amount at 12 or more confirmations.
Repeating confirmation returned the same journal. All 17 journals balanced individually,
with exact totals for each type and a 3 USDC fee. The backend-only paid run used 32.000001
and 24.999999 USDC and withdrew 24.999999 USDC. These are test amounts only.

Anvil used a mock USDC contract and disposable local accounts. The script created participant
identities, locked squads, pending entries and prices directly, advanced competition status,
asserted MFA in the withdrawal RPC and sent funds from the second winner's local account.
Browser interaction covered administrator login and approval. Hosted signup, paid join,
live prices, scheduling, participant signing and withdrawal authorization still need one
connected Base Sepolia run. The treasury Worker has a separate local withdrawal test.

The free-entry regression used 60 USDC from the administrator. Replacing the synthetic
funding evidence with its Anvil receipt invalidated the first approval. A fresh approval
settled and both claims and the fee reconciled. All three journals balanced individually.

The treasury smoke now reverses its fixture effects on the shared settlement account. An earlier
31 USDC fixture residue was removed locally after confirming zero withdrawals, journals and lines.
After the paid and free runs both shared balances returned to zero. Cleanup left the original
two users and two competitions, with zero journals, ledger lines, deposits, withdrawals,
escrow transactions, claims, signing intents, approval batches or seals.

No remote migrations, real-network transactions, commits, pushes, or deployments
were performed. The original uncommitted workspace is preserved. `.env.local` was
not edited. Local test secrets (Cloudflare always-pass captcha keys) must never be
copied into hosted environments.

## Evidence levels

- **Browser action**: real Chromium interaction, Next.js server action, local Supabase result checked.
- **SQL integration**: real local PostgreSQL execution, including rejected operations; fixtures rolled back.
- **Backend integration**: application backend functions against real local Supabase; labelled fixtures.
- **Unit/controlled**: mocks/pure functions, useful but not an end-to-end integration claim.
- **Render-only**: page/UI checked; mutations are not verified by that result.

## Complete feature inventory

| Feature | UI | Backend/action | Database dependency (local) | Evidence | Exposure |
|---|---|---|---|---|---|
| Guest-first landing/preview | Yes | Tier board, public competitions, leaderboard | coins/competitions/scores present | Browser; initial MarketPulse API request count 0 | Enabled |
| Signup | Yes | signUpAction | Supabase Auth/profiles present | Auth gate: captcha is enforced server-side (`captcha_failed` without a token); signup returns no session until the email OTP is verified | Enabled |
| Six-digit email OTP | Yes | verify/resend OTP actions, confirm route | Supabase Auth + Mailpit | Auth gate: Mailpit received the 6-digit code, verification created a session and aal1 state | Enabled |
| Password login | Yes | signInAction | Supabase Auth/profiles present | Browser action | Enabled |
| Logout | Yes | signOutAction | Supabase Auth present | Production-mode browser action passed | Enabled |
| Password reset | Yes | forgot/reset actions | Supabase Auth + Mailpit | Auth gate: recovery email + code changed the password; the old password was rejected and the new one accepted | Enabled |
| MFA | Yes | enroll/challenge/assurance helpers | Supabase Auth TOTP | Auth gate: TOTP enrollment, challenge upgrade to aal2 and per-login aal1→aal2 requirement all passed | Enabled |
| Guest picks/restoration | Yes | local storage + authenticated catalogue | No guest writes; coins/squads after auth | Browser: two guest picks restored after real login; signup transition separately unverified | Enabled |
| Five-tier builder/draft | Yes | saveDraftSquadAction, assert_five_tier_team, save_draft_squad | coins/squads/squad_coins present | Browser save; SQL positive and rejected size/budget/tier/captain/stablecoin cases | Enabled |
| Dashboard/team/captain/points | Yes | dashboard loader | squads/entries/scores/points_wallets/USDC present | Browser render-only; scoring unit tests | Enabled |
| Notifications | Yes | mark-one/mark-all actions; join/leave inserts | notifications present | Browser mark-all action; SQL creation; mark-one only inspected/unit | Enabled |
| Competitions listing/details | Yes | public listing/detail/entry loaders | competitions/entries present | Browser render and real detail/join/leave | Enabled |
| Free competition join | Yes | joinCompetitionAction/join_competition | squads/entries/notifications present | Browser action; SQL snapshot/replay/negative tests | Enabled |
| Paid entry confirmation | Admin receipt verification | confirm_verified_paid_entry | entries, squads, wallets, reservations and journals | Local Anvil verified four paid entries, cross-path replay and SQL rollback | Public paid join disabled |
| Draft persistence/reset | Yes | profile preference and join RPC | keep_squad_between_competitions/squad_persistence present | Browser preference write; SQL both user and competition reset modes | Enabled |
| Leave competition | Yes | leaveCompetitionAction/leave_competition | entries/notifications present | Browser action; SQL predeadline/decrement/not-entered rejection | Enabled for free entries before lock |
| Entries | Yes | entries loader | entries/squad_coins/prize claims present | Browser render-only; SQL locked snapshots | Enabled |
| Leaderboard/scoring | Yes | scoreCompetitionById, scoreSquad, leaderboard loader | snapshots/scores/breakdown/points ledger present | Backend integration: actual scorer scores 60/48/36/24 with five persisted breakdowns per participant and captain 2x; scorer retry is exactly-once | Enabled |
| Performance Points | Yes | wallet loader/points ledger RPC | points_wallets/points_ledger present | Unit and render-only; separate from USDC | Enabled |
| Public profiles | Yes | get_public_profile RPC | profiles present | Code/unit; specific profile browser flow not completed | Enabled; integration outstanding |
| Account settings | Yes | profile/settings actions | profiles present | Browser persistence preference; other profile edits unverified | Enabled |
| USDC wallet/balances | Yes | custodial wallet RPC/loader | USDC accounts/journals/lines present | Render-only plus SQL balanced journals/fee/refund tests | Ledger reads enabled |
| Receive-only deposit addresses | Yes | xpub provisioning/assign RPC | deposit addresses/wallet accounts present | xpub unit tests; successful production provisioning not exercised | Optional configuration required; cannot sign |
| Withdrawal request/cancellation | Yes | request/release RPCs and actions | withdrawals/USDC accounts present | SQL reserve/cancel/replay/MFA rejection, local participant prize withdrawal and separate treasury Worker Anvil test | Reservation and local signing only |
| Deposits/watcher | Yes (history) | internal watcher and verified deposit RPC | deposit events/cursors/ledger present | SQL replay/chain/confirmation rejection; controlled watcher tests | Scheduled watcher disabled by default |
| Admin overview/user management | Yes | admin loaders/role/status actions | profiles/role audit present | Admin pages render-only; founding-role unit protections | Enabled for admins; full mutation E2E outstanding |
| Competition management | Yes | create/publish/pause/cancel actions | competitions/admin audit present | Browser E2E: real clicks create/edit/publish/pause/resume/cancel the fixture, each server action returns the redirect notice, the database matches, and six audit records are written | Enabled |
| Admin funding/accounting | Yes | receipt verification and contribution RPC | contributions/USDC journals present | SQL 60 gross/3 fee/57 net and full refunds; Anvil funding verify/replay | Manual receipt reconciliation; hosted execution disabled |
| Winner approval | Yes | approveAdminSelectedWinners, atomic replacement RPC | approvals/mode present | Backend integration; duplicate/cap/unauthorized/failed replacement rejection, failed replacement preserves prior batch | Enabled after finalized results |
| Ranked payouts | Admin exact amounts | buildAdminSelectedSettlementPlan | approval batches and seals | Local Anvil matched the sealed hash and individual allocations | Automatic settlement blocked |
| Prize settlement/reconciliation | Yes | escrow receipt reconciliation/prize credit RPC | settlements/claims/USDC ledger present | SQL exactly-once/replay/wrong-user/underpayment; actual local Anvil settle → `CompetitionSettled`/`PrizeAllocated` reconciliation → claim → exactly-once USDC credit and lifecycle replay | Manual verified reconciliation; hosted signing disabled |
| Tx intent dashboard/control plane | Yes | local admin intent actions/store/worker + `workers/treasury-signer` | intents/events/leases and atomic hash binding | Local Phase 3/4 and 15 treasury checks passed | Local Anvil only |
| Help/terms/privacy/disclaimer | Yes | Static content | None | Browser render-only; five-tier copy reviewed | Public |
| Onboarding guide | Yes | guided navigation + save event | Browser storage/profile onboarding | Unit target/navigation tests; real complete six-step tour not exercised | Enabled |

## API inventory

| Endpoint | Authentication | Dependencies | Verification |
|---|---|---|---|
| GET /api/market/catalogue | Public | CoinGecko/shared snapshot | Controlled dedup/cache/429/abort tests; actual 100-coin browser catalogue |
| GET /api/username/available | Public + IP limiter | is_username_available | Previous HTTP smoke + validation unit tests; not a signup completion claim |
| GET /api/wallet/provision | Public provider status | Provider config | Previous HTTP smoke |
| POST /api/wallet/provision | Verified email + active user | xpub/deposit assignment | Unit restrictions; successful address provisioning not integration-complete |
| POST /api/internal/market-automation | Automation secret | market job claims/tier sync/snapshots/scorer | Unauthorized response tested; tier sync exercised by browser; full scheduled scoring cycle outstanding |
| POST /api/internal/deposit-watcher | Watcher secret + enabled flag | Base RPC/cursors/deposit ledger | Unauthorized/disabled controlled tests; actual real-network scan not run |
| GET /auth/callback | Exchange code | Supabase Auth | Unit/code; OAuth round-trip outstanding |
| GET /auth/confirm | Valid OTP hash/type | Supabase Auth | Unit; real email confirmation round-trip outstanding |
| GET /auth/signout | Session | Supabase Auth | Production-mode browser sign-out passed |

The retired FP rewards and ad-hoc catalogue import routes remain removed. No swap
routes, external-wallet connection, paid entries, or real-network signing were enabled.

## Executed results

The earlier full Jest and browser results below predate the ranked approval changes. The affected
Jest suites passed with the live watcher test skipped. Typechecking, lint and the production build
passed. A separate Chromium run verified the new approval form through claim reconciliation.

| Command/check | Actual final result |
|---|---|
| `npm run typecheck` | PASS |
| `npm run lint` | PASS; Next.js lint deprecation notice only |
| `npm test -- --runInBand` | **41 suites passed; 355 tests passed; 1 skipped; 0 failed** |
| `npm run build` | PASS; 29 static pages; webpack cache-serialization notices |
| `forge test` from `contracts` | **22 passed; 0 failed** (includes the legacy suite, which is not used by the app) |
| `supabase/tests/recovery_release.sql` via local Docker psql | PASS, ROLLBACK |
| `supabase/tests/prize_credit_exactly_once.sql` via local Docker psql | PASS, ROLLBACK |
| `supabase/tests/draft_squad_persistence_checks.sql` via local Docker psql | PASS, ROLLBACK |
| `npx --yes tsx scripts/recovery-local-winner-verification.mjs` | PASS, actual backend/local database + five-tier scoring |
| `RECOVERY_SETTLEMENT_ANVIL=1 npx --yes tsx scripts/recovery-local-winner-verification.mjs` | PASS, free entries, stale approval refusal, claims, fee and three balanced journals |
| `RECOVERY_PAID_ANVIL=1 npx --yes tsx scripts/recovery-local-winner-verification.mjs` | PASS, four paid entries, replay across both backend paths, 24.999999 USDC withdrawn and 17 balanced journals |
| `RECOVERY_APPROVAL_BROWSER=1 RECOVERY_PAID_ANVIL=1 npx --yes tsx scripts/recovery-local-winner-verification.mjs` | PASS, fresh production build, Chromium replacement, 25.999999 USDC withdrawn, empty escrow and 17 balanced journals |
| Targeted Jest after atomic confirmation | PASS, 30 tests across escrow verification, prize credit and in-app wallet architecture |
| `RECOVERY_APPROVAL_BROWSER=1 RECOVERY_SETTLEMENT_ANVIL=1 npx --yes tsx scripts/recovery-local-winner-verification.mjs` | Passed with a fresh local build and Supabase as the single CAPTCHA verifier. Scoring retry, separate administrator login, replacement approval, audit hash, seal, Anvil settlement and both claim replays matched. |
| `npx --yes tsx scripts/phase3-anvil-worker-smoke.mjs` with process-only local credentials | PASS |
| `npx --yes tsx scripts/phase4-anvil-control-plane-smoke.mjs` with process-only local credentials | PASS |
| `node scripts/recovery-run-local-phases.mjs` | PASS, process-only local Supabase credentials |
| `node scripts/recovery-auth-gate.mjs` | **ALL_PASS 14/14**: captcha enforced, OTP email delivery, refresh replay, reset round trip, TOTP aal2 |
| `node scripts/recovery-fresh-db-migration-order.mjs --isolated` | All 24 recorded migrations, ten pending migrations and three SQL suites passed in a disposable local database. |
| `node supabase/tests/custodial_usdc_db_anvil_e2e.mjs` | **14/14**: deposit, withdrawal reservation, escrow accounting on local Postgres + Anvil |
| `npx --yes tsx scripts/hosted-treasury-signer-anvil-smoke.mjs` | **15/15 PASS** including 12 confirmations, cancellation denial, lost broadcast response and lost ledger response |
| `node scripts/base-sepolia-postdeploy-check.mjs` with process-only read configuration | PASS, read-only |
| `node scripts/recovery-local-browser-smoke.mjs` | PASS, production build/start; **28 browser checks** including a real Turnstile token and the full admin mutation workflow |

`npx supabase test db` (pgTAP harness) cannot run these files through the CLI on
this Windows setup: the files are assertion scripts rather than TAP plans, and the
CLI passes a Unix-style path into the container. They were executed directly with
`psql` inside the local database container; results above are from that path.

Earlier browser attempts failed on development compilation/network-idle timing,
streamed navigation timing, test assertions against hidden success messages or
already-selected buttons, and a genuine locale timestamp hydration mismatch.
The mismatch was fixed using deterministic UTC rendering and hydration-stable
initial account/market state. The admin workflow now drives real clicks and verifies
the server-action redirect header, database state and audit rows, and re-renders the
listing from a fresh server load at each step. The client router re-render after a
streamed action redirect remains flaky in this local Windows/browser combination and
is recorded as unverified rather than claimed. Email, OTP, password-reset and MFA
completion are not established by this smoke.

The skipped Jest test is `LIVE Local Staging E2E: Cloudflare Worker -> HTTP Endpoint
-> Local Supabase -> Base Sepolia RPC` in `deposit-watcher.test.ts`, gated by
`RUN_LIVE_STAGING_E2E`. It has fixed seed-address/liability assumptions and was not
enabled here. This leaves the live scheduled watcher path unverified.

Final First Load JS: landing/dashboard **125 kB**, builder **131 kB**, competitions
**125 kB**, details **127 kB**, wallet **126 kB**, help **123 kB**. The earlier baseline
was approximately 223–231 kB on the corresponding application routes. These are
bundle measurements; no new production latency or hosted navigation claim is made.

## Authentication gate evidence (local)

`scripts/recovery-auth-gate.mjs` drives the real local Auth API (no stored
credentials) with the local stack aligned to `supabase/config.toml`:
`GOTRUE_MAILER_AUTOCONFIRM=false`, TOTP enroll/verify enabled, captcha enabled
with Cloudflare's always-pass local test credentials,
and Mailpit (container `supabase_inbucket_crypto-fantasy-league`,
http://127.0.0.1:54324) as the mail catcher. Final result: **ALL_PASS, 14/14**:

- Captcha is enforced: signup/login without a token returns `captcha_failed`.
- Signup creates **no session** until the email OTP is verified.
- Mailpit receives the 6-digit code; verification returns a session at aal1.
- Global logout invalidates refresh-token replay.
- Password sign-in succeeds; reset email + code changes the password, the old
  password is rejected and the new one accepted.
- TOTP enrollment returns a factor/secret; challenge upgrades to aal2; a fresh
  login stays aal1 until the MFA challenge is completed.
- Fixture user is deleted at the end; no credentials are written to disk.

The combined Chromium run used Supabase Auth as the sole CAPTCHA verifier with the local
test widget. For Preview and Production, configure the real Turnstile secret in Supabase
Bot and Abuse Protection, verify that missing tokens fail and set `NEXT_PUBLIC_TURNSTILE_SITE_KEY`
in Next.js. Leave `TURNSTILE_SECRET_KEY` unset in Next.js in this setup so the application
forwards the single-use token without redeeming it first. Real hosted verification is outstanding.

## Local database verification

`node scripts/recovery-fresh-db-migration-order.mjs --isolated` creates a disposable
PostgreSQL database in the local Supabase container, imports the local Auth schema
without user data, restores the Auth user primary key and public role defaults, then
applies all 24 recorded migrations and ten pending migrations. All three SQL suites
passed and the script removed the disposable database. Omitting `--isolated` resets
the existing local Supabase database. The updated prize credit SQL suite passed, including
public approved results, private notes, immutable batch privileges and anonymous RPC denial.

Proven hazard: after the recorded directory alone, `join_competition` has
`draftReset=false` and omits the entry notification. Applying
`20261212000008_harmonize_five_tier_and_platform.sql` restores both. **Hosting
rule: the harmonization migration must ship with (or immediately after) the
five-tier migration; never run the applied-directory migrations alone.**

### Canonical pending migration order

1. `20261209000002_base_sepolia_custodial_usdc.sql`
2. `20261209000003_competition_test_flag.sql`
3. `20261210000004_full_platform_features.sql`
4. `20261211000005_prize_credit_and_winner_modes.sql`
5. `20261211000006_chain_tx_signing_intents.sql`
6. `20261212000007_chain_tx_worker_phase3.sql`
7. `20261212000008_harmonize_five_tier_and_platform.sql`
8. `20261213000009_ranked_approval_snapshots.sql`
9. `20261213000010_treasury_broadcast.sql`
10. `20261213000011_confirm_paid_entry.sql`

After the migrations are applied, the script seeds two disposable local profiles (so
`recovery_release.sql` can run), executes all three SQL suites, and deletes the
profiles. `recovery_release.sql`, `prize_credit_exactly_once.sql` and
`draft_squad_persistence_checks.sql` roll back their fixtures.

The local schema now enforces the production constraints for chain tx intents:
`chain_id = 84532` and `confirmations_required >= 12`. The Phase 3/4 workers were
updated to run against a loopback Anvil with chain id 84532 and 12 confirmations
(the smokes mine the remaining 11 blocks after each receipt). The local dev
signer still refuses Base Mainnet and refuses any non-loopback RPC, so this
cannot reach a real network. The migration source was not weakened.
## Chain and signing truth

Read-only deployed contract check passed:

- Chain: **84532**.
- Escrow: `0x1b4B825394FD6C09fbaf5d9282Fca86bD9fBC923`.
- Runtime bytecode: **9,868 bytes**.
- Native USDC: `0x036CbD53842c5426634e7929541eC2318f3dCF7e`, USDC, 6 decimals.
- Fee recipient: `0xDf823F29C289185F36FC07d727a6018b01bED16d`.
- Checked super admin: `0xC76fc317d0EEC6e9AF8f6e9231517Fa8E42d3C1c` holds all four checked roles.
- Paused: **false**; competitionCount: **2**. Lifecycle deployment was not repeated.

Receive-only HD xpub wallets contain no private signing material. The Anvil worker
and admin control plane execute only locally, using public Anvil fixtures. Phase 3
verified one submission and unchanged replay; Phase 4 verified create/fund/cancel,
confirmed-intent retry denial, and retryable-intent requeue. SQL tests additionally
verified lease exclusion, owner rejection, and recovery after expiry. Failed/reverted
receipts are covered by controlled worker tests, not by a new real-network transaction.

### Hosted treasury signer (implemented, locally proven, not deployed)

`workers/treasury-signer` is a self-contained Cloudflare Worker that signs
**USDC transfer withdrawals only** (`kind=usdc_transfer`,
`signer_ref_kind=platform_treasury`) on chain **84532**. It is intentionally
narrow: escrow admin operations and `user_participant` signers are rejected.

Safety controls: `TREASURY_WORKER_ENABLED` must be the string `"true"`,
`TREASURY_WORKER_PAUSE=1` is a kill switch, URLs must be HTTPS and non-local,
the treasury address must match the signing key, and `POST /run` requires an
HMAC-SHA256 signature over `${timestamp}.${nonce}.${body}` (300 s skew). Policy
verifies chain, canonical Base Sepolia USDC, function/args, the linked withdrawal
record (`related_withdrawal_id` match, status `signing_disabled|queued`),
destination/amount equality and a hard cap of `1_000_000_000` base units
(1,000 USDC). The minimum is 12 confirmations. An atomic database operation binds the hash
and reservation before broadcast. A confirmed revert permits release. Uncertain submissions,
missing receipts and event mismatches retain the reservation. Permanently missing transfers
need operator reconciliation. See `workers/treasury-signer/README.md`.

Evidence: `npx --yes tsx scripts/hosted-treasury-signer-anvil-smoke.mjs` =
**15/15 PASS** (real 15 USDC transfer on local Anvil chain 84532, balances and
ledger reconciled, replay claimed 0 rows and did not resubmit, tampered
recipient blocked, 1,500 USDC blocked by cap, PostgREST store claim exercised,
fixtures removed). Unit tests: **25/25** across `policy.test.ts` /
`store.test.ts`. This is Anvil evidence only: the worker has never signed on
Base Sepolia and no Cloudflare deployment, secret or cron exists.

The operator must configure dedicated authority in the Worker secret store before activation.
Deployment, monitoring and a pause and recovery drill remain outstanding.

## Production configuration (names only)

Required: `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SUPABASE_URL`, one of
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`/`NEXT_PUBLIC_SUPABASE_ANON_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_CHAIN_ID` (84532), and
`NEXT_PUBLIC_ENABLE_MAINNET` (false).

Market/automation: `MARKET_DATA_PROVIDER`, `COINGECKO_BASE_URL`,
`COINGECKO_DEMO_API_KEY` or `COINGECKO_API_KEY` (recommended existing/free key),
`COINGECKO_API_HEADER`, `MARKET_DATA_TIMEOUT_MS`, catalogue screening settings,
`MARKET_AUTOMATION_SECRET` and worker `APP_BASE_URL`.

Base Sepolia reconciliation: `BASE_SEPOLIA_RPC_URL` (server-only preferred),
`NEXT_PUBLIC_RPC_URL` only if it has no private provider credential,
`COMPETITION_ESCROW_ADDRESS`, matching optional
`NEXT_PUBLIC_COMPETITION_ESCROW_ADDRESS`, `ESCROW_DEPLOYMENT_BLOCK`,
`NEXT_PUBLIC_USDC_ADDRESS`, `NEXT_PUBLIC_USDC_DECIMALS`, and explorer URL.

Optional receive-only provisioning: `IN_APP_WALLET_PROVIDER`, `WALLET_HD_XPUB`.
Keep watcher disabled until approved: `DEPOSIT_WATCHER_ENABLED`,
`DEPOSIT_WATCHER_SECRET`, confirmation/range/window settings.

Auth uses `NEXT_PUBLIC_TURNSTILE_SITE_KEY` and `NEXT_PUBLIC_GOOGLE_OAUTH_ENABLED`.
Verify Supabase CAPTCHA enforcement, email templates, SMTP and allowed
callback/reset URLs separately. Never install private keys,
worker signer credentials, or `SIGNING_CONTROL_PLANE_ALLOW_LOCAL` in hosted Next.js.

### Exact environment matrix (names only, no values)

| Scope | Classification | Variable names |
|---|---|---|
| Preview and Production | Public | `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_APP_NAME`, `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` or `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, `NEXT_PUBLIC_GOOGLE_OAUTH_ENABLED` |
| Network | Public | `NEXT_PUBLIC_CHAIN_ID`, `NEXT_PUBLIC_ENABLE_MAINNET`, `NEXT_PUBLIC_ENABLE_TESTNET`, `NEXT_PUBLIC_DEMO_MODE`, `NEXT_PUBLIC_RPC_URL` (credential-free), `NEXT_PUBLIC_BLOCK_EXPLORER_URL`, `NEXT_PUBLIC_USDC_ADDRESS`, `NEXT_PUBLIC_USDC_DECIMALS`, `NEXT_PUBLIC_COMPETITION_ESCROW_ADDRESS` |
| App and watcher | Server only | `COMPETITION_ESCROW_ADDRESS`, `ESCROW_DEPLOYMENT_BLOCK`, `IN_APP_WALLET_PROVIDER`, `DEPOSIT_WATCHER_ENABLED`, `DEPOSIT_WATCHER_MIN_CONFIRMATIONS`, `DEPOSIT_WATCHER_MAX_BLOCK_RANGE`, `DEPOSIT_WATCHER_MAX_WINDOWS_PER_RUN` |
| Market | Server only | `MARKET_DATA_PROVIDER`, `COINGECKO_BASE_URL`, `COINGECKO_API_HEADER`, `MARKET_DATA_TIMEOUT_MS`, `SNAPSHOT_MAX_SKEW_MINUTES`, `CATALOGUE_EXCLUDE_STABLECOINS`, `CATALOGUE_MIN_MARKET_CAP_USD`, `CATALOGUE_MIN_VOLUME_24H_USD`, `CATALOGUE_MAX_PER_PAGE` |
| App | Secrets and sensitive server configuration | `SUPABASE_SERVICE_ROLE_KEY`, `BASE_SEPOLIA_RPC_URL`, `COINGECKO_DEMO_API_KEY` or `COINGECKO_API_KEY`, `WALLET_HD_XPUB` (privacy-sensitive public derivation key) |
| CAPTCHA | Secret | `TURNSTILE_SECRET_KEY` is for app-only verification. Omit it from Next.js when Supabase verifies the token. |
| Scheduling Workers | Server only | `APP_BASE_URL` for each isolated environment |
| Scheduling Workers and app | Shared secrets | `MARKET_AUTOMATION_SECRET` for market automation, `DEPOSIT_WATCHER_SECRET` for deposits |
| Treasury Worker | Server only | `TREASURY_WORKER_ENABLED`, `TREASURY_WORKER_PAUSE`, `TREASURY_WORKER_ID`, `REQUIRED_CONFIRMATIONS`, `MAX_SINGLE_WITHDRAWAL_BASE_UNITS`, `LEASE_SECONDS`, `MAX_BATCH`, `TREASURY_ADDRESS`, `SUPABASE_URL` |
| Treasury Worker | Secrets | `TREASURY_PRIVATE_KEY`, `TREASURY_WORKER_HMAC_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `BASE_SEPOLIA_RPC_URL` |
| Local only | Omit from all hosting | `SIGNING_WORKER_ALLOW_LOCAL`, `SIGNING_CONTROL_PLANE_ALLOW_LOCAL`, `SIGNING_WORKER_TREASURY_PRIVATE_KEY`, `SIGNING_WORKER_ESCROW_ADMIN_PRIVATE_KEY`, `SIGNING_WORKER_PARTICIPANT_KEYS_JSON` |

Local test values (Cloudflare always-pass captcha keys, local Supabase URL/keys)
are never valid in Preview or Production. Use separate secret stores per environment.
Treasury signing and trigger credentials belong only in the dedicated Worker.
Vercel project `crypto-fantasy-league` (`prj_dMWovY3iKyKOSFCsbEcmWH9soNTg`) was
inspected read-only: **Preview has zero environment variables**, so a preview
deployment cannot run the application today. Production lists the core application
variable names (Turnstile site key, FP pricing, market automation secret, service
role key, demo/testnet flags) but no escrow variable was observed, and encrypted
values (including `NEXT_PUBLIC_ENABLE_MAINNET`, watcher-disable flags and escrow
address) were not read. Hosted configuration readiness therefore remains unverified;
local presence does not establish it.

## Coordinated rollout blockers

1. Scheduled live scoring/market automation cycle must be run once and reconciled.
2. Hosted configuration audit and a populated Preview environment; confirm
   `NEXT_PUBLIC_ENABLE_MAINNET=false`, deposit-watcher disabled, escrow address and
   deployment block, and real (non-test) Turnstile keys in Preview/Production.
3. Approved migration ordering: the harmonization migration must be applied with the
   five-tier migration and recorded in migration history.
4. Approval to push/deploy, isolated preview database with verified migration
   history, controlled promotion, post-deploy reads and monitoring.
5. Receive-only xpub addresses cannot authorize token approvals, escrow entries or claims.
   Implement the agreed signing path and verify the complete signup-to-withdrawal flow on
   Base Sepolia with authorized wallets, transaction hashes and ledger reconciliation.
6. Approve five decreasing payouts totaling 95 USDC for the ten-player example and decide
   how to resolve ties at paid ranks. The current count rounds down with a one-winner minimum.

Preview additionally needs a browser pass with real mail and real captcha keys
(the local gate already covers OTP/reset/MFA/captcha with test credentials).
Production adds backup and a reviewed migration delta. No need to duplicate the
escrow deployment. Hosted signing, withdrawals, paid entries and Mainnet remain
disabled throughout the application test release.
## Recovery branch preparation

The fetched upstream main is `f281265e20d1afc2bf11caa5295007fca950b2fc`, containing
the PR #14 commits `3f6607f`, `1112b7e`, `f281265`. The original workspace remains
on main at `4382ea9` with its uncommitted work.

The recovery branch is prepared in a separate local Git worktree:
`recovery/base-sepolia-application-verification`, based on upstream main. Intended
application, contract, worker, migration, test and documentation changes are copied
using a temporary Git index and a binary patch. The original index, HEAD, environment
files and working changes are not replaced. Logs, backup files and temporary CLI
state stay in the original workspace rather than becoming release changes.

No recovery commit or push has been made. The proposed PR text is in
`docs/RECOVERY_PR_DESCRIPTION.md`. Remaining integration gates must be acknowledged
before approval to commit/push or deploy.
