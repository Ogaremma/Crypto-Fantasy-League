# Competition Lifecycle & Settlement Architecture

## 1. Lifecycle State Machine
`upcoming` → `registration_open` → `registration_closed` → `in_progress` → `completed` → `settled`  
(plus `paused` and `cancelled` before `settled`)

- Enforced in PostgreSQL (`trg_enforce_competition_status_transition`), TypeScript (`src/lib/competitions/lifecycle.ts`), and Solidity (`CompetitionEscrow.updateCompetitionStatus`).

## 2. Entry, Lock & Blind Draft Rules
1. **Draft Squad:** Up to 20 eligible non-stablecoin assets within the user's `fp_wallets.balance` (700 FP starting budget), with `starter` and `substitute` roles and exactly 1 captain (must be a starter).
2. **Entry Lock (`join_competition`):** Atomically creates an immutable competition snapshot (`is_snapshot = true`) copying selected assets, current FP salaries, `role`, and `is_captain`. Protected against mutation by `trg_prevent_competition_squad_mutation` and `trg_prevent_competition_squad_coin_mutation`.
3. **Blind Draft Privacy:** RLS and `redactBlindDraftEntries()` hide opponent squad details until competition lock (`registration_closed` / `in_progress` / `competition_starts_at`).
4. **Paid Entry Gate:** Currently blocked (`entry_fee > 0` rejected in `join_competition`, `financiallyConfirmed: false`) until Base Sepolia escrow + custodial USDC are explicitly approved.

## 3. Scoring & Settlement Bridge (`backend/escrow/settlement.ts`)
1. **Snapshots:** Opening snapshots captured at `competition_starts_at`, closing snapshots at `competition_ends_at` (`backend/market-data/automation.ts`).
2. **Scoring:** Active formula is `pct_change_v1` (`competitions.scoring_version` default); `winsorized_mean_v2` is opt-in per competition. Only starters score; captain receives `2x`; substitutes score `0`.
3. **Commitment Hash:** `computeCompetitionResultHash(competitionId, scoringVersion, rankedParticipants)` generates a deterministic `keccak256` commitment stored immutably on-chain via `CompetitionEscrow.settleCompetition(..., resultHash)`.
4. **Prize Distribution & Ties:**
   - 0% fee on USDC deposits; no extra entry surcharge on top of participant stakes.
   - 5% platform fee (`500 bps`) applies to **total gross competition funding** (`participantEntryPool + adminPrizePool`), including admin-funded free-to-play competitions; 95% remains available for prizes.
   - On cancellation, participants and admins receive 100% of their gross contributions back (0% platform fee retained).
   - Top 50% winners (`max(1, floor(N / 2))`) with equal splitting of combined position allocations for tied ranks, including ties spanning the 50% cutoff (`cutoffTieCount`).
   - Integer-division rounding dust (`< winners.length`) deterministically awarded to `winners[0]` so zero USDC is stranded.
5. **Reconciliation:** `reconcileSettlementAgainstOnChain()` verifies `resultHash`, `totalDistributed`, and `winnerCount` against on-chain `CompetitionSettled` events before marking DB settlement complete.
