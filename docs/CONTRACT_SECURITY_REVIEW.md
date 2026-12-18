# Smart Contract Security Review: `CompetitionManager.sol`

- **Target:** `contracts/src/CompetitionManager.sol`
- **Target Network:** Base Sepolia (Chain ID `84532`) — Development/Testnet only
- **Paid Competitions Status:** **DISABLED** — Do NOT deploy this contract or enable real-money USDC transactions until every Critical and High finding below is remediated, tested, and independently audited.

---

## Executive Summary

`CompetitionManager.sol` is an early prototype skeleton and is **NOT safe for deployment or real-value custody**. It currently lacks access control on all administrative functions, simulates USDC deposits/withdrawals without transferring tokens, mixes ETH wei and USDC 6-decimal balances in a single mapping, lacks separate accounting for admin prize contributions, and has no payout or cancellation refund logic.

---

## Findings

### [CRITICAL-1] Complete Absence of Access Control on Privileged Functions
- **Lines:** 101–141 (`createCompetition`), 214–220 (`updateCompetitionStatus`), 223–233 (`claimPlatformFees`)
- **Detail:** All three functions contain `// TODO: Add access control` and are callable by **any external address**.
- **Impact:** Any attacker can create spam competitions, prematurely flip live competitions to `Settled` or `Cancelled`, reopen closed registrations, or call `claimPlatformFees` to zero out `comp.platformFee`.
- **Remediation:** Implement role-based access control (e.g., OpenZeppelin `AccessControl` with distinct `DEFAULT_ADMIN_ROLE` / super-admin, `ADMIN_ROLE`, and `ORACLE_ROLE`/`SETTLER_ROLE`) and enforce role modifiers on all privileged functions.

### [CRITICAL-2] Simulated Deposits & Withdrawals (No Actual ERC-20 Transfers)
- **Lines:** 144–148 (`deposit`), 159–166 (`withdraw`), 223–233 (`claimPlatformFees`)
- **Detail:**
  - `deposit(uint256 amount)` increments `userBalances[msg.sender] += amount` without calling `usdc.transferFrom(msg.sender, address(this), amount)`. Any user can mint arbitrary virtual balance for free.
  - `withdraw(uint256 amount)` and `claimPlatformFees()` have commented-out `usdc.transfer(...)` calls and never move real tokens.
- **Impact:** Unlimited balance inflation if ever connected to real withdrawal logic; complete mismatch between on-chain token custody and contract accounting.
- **Remediation:** Use OpenZeppelin `SafeERC20` (`safeTransferFrom` on deposit, `safeTransfer` on withdraw/payout/fee claim), follow Checks-Effects-Interactions, and add `ReentrancyGuard`. Never represent simulated funding as real on-chain funding.

### [CRITICAL-3] ETH / USDC Unit & Asset Collision in `userBalances`
- **Lines:** 44, 144–156 (`deposit` and `depositETH`)
- **Detail:** `depositETH()` credits `msg.value` (18-decimal ETH wei) into the **exact same** `userBalances[msg.sender]` mapping used for 6-decimal USDC!
- **Impact:** Depositing `1 wei` of ETH (`1e-18 ETH`) credits `1` unit of USDC (`1e-6 USDC`); depositing `0.001 ETH` (`1e15 wei`) credits `1,000,000,000 USDC` ($1 billion) in platform balance! Additionally, ETH sent to the contract has no withdrawal path and is permanently locked.
- **Remediation:** Remove `depositETH()` entirely. The payment currency is **USDC only** (6 decimals on Base / Base Sepolia). Reject accidental ETH transfers (no `payable` / `receive()`).

### [HIGH-1] Missing Separate Admin Prize Contribution Accounting & On-Chain Verification
- **Lines:** 24–38 (`struct Competition`), 192–195 (`enterCompetition`)
- **Detail:** `Competition` has only a single `prizePool` field populated by participant entry fees. There is no `addAdminPrizeContribution(uint256 competitionId, uint256 amount)` function pulling verified USDC from an authorized administrator's wallet, and no separation between `participantEntryPool` and `adminPrizeContributionPool`.
- **Impact:** Cannot verify on-chain that admin prize contributions came from an administrator's wallet or guarantee that the 5% platform fee (`PLATFORM_FEE_BPS = 500`) is applied consistently to combined gross competition funding (participant entries + admin contributions, never to user deposits) with 100% refunds on cancellation.
- **Remediation:** Track `participantEntryPool`, `platformFeeAccrued`, and `adminPrizePool` separately. Pull admin prize contributions via `usdc.safeTransferFrom(msg.sender, address(this), amount)` restricted to `COMPETITION_ADMIN_ROLE`, emitting `AdminPrizeContributed(competitionId, msg.sender, amount)`, computing the 5% fee across combined gross funding (`participantEntryPool + adminPrizePool`), and refunding 100% of gross contributions (0% fee retained) to participants and admins if cancelled.

### [HIGH-2] Missing Winner Payout, Tie-Splitting, and Cancellation Refund Logic
- **Lines:** Entire contract
- **Detail:** There is no function to distribute `prizePool` to winners after settlement (including equal sharing of combined allocations for tied positions), nor any refund path if a competition is cancelled.
- **Impact:** Any real USDC escrowed in `prizePool` would be permanently locked in the contract.
- **Remediation:** Implement pull-based (claimable) winner settlement (e.g., Merkle root or batched verified payout credits with strict `totalPayout <= netParticipantPool + adminPrizePool` invariant) and pull-based full entry-fee refunds on `Cancelled` competitions (returning `entryFee`, including the withheld `platformFee`, to each participant).

### [HIGH-3] Zero `squadId` Sentinel Allows Re-Entry Bypass
- **Lines:** 59, 184, 199
- **Detail:** Duplicate entry prevention checks `if (userEntries[competitionId][msg.sender] != 0) revert AlreadyEntered(competitionId);`, but does NOT reject `squadId == 0`!
- **Impact:** A user passing `squadId = 0` can call `enterCompetition` repeatedly, inflating `currentParticipants` and `prizePool` and bypassing the one-entry-per-user invariant.
- **Remediation:** Track entry membership with a dedicated `mapping(uint256 => mapping(address => bool)) hasEntered` and validate `if (squadId == 0) revert InvalidSquad(squadId);`.

### [MEDIUM-1] Missing On-Chain Window, Status Transition, and Fee Validation
- **Lines:** 101–141 (`createCompetition`), 179–205 (`enterCompetition`), 214–220 (`updateCompetitionStatus`)
- **Detail:**
  - `createCompetition` does not validate `registrationOpensAt < registrationClosesAt <= competitionStartsAt < competitionEndsAt`, nor `maxParticipants >= 2`.
  - `enterCompetition` checks `comp.status == RegistrationOpen` but does not check `block.timestamp >= comp.registrationOpensAt && block.timestamp <= comp.registrationClosesAt`.
  - `updateCompetitionStatus` allows arbitrary transitions (e.g., `Settled -> RegistrationOpen` or `Cancelled -> Settled`).
- **Impact:** Invalid schedules, late entries after registration close, or re-opening settled competitions.
- **Remediation:** Enforce strict timestamp ordering, block-timestamp window checks on entry, and an explicit state-transition matrix matching the off-chain lifecycle.

### [MEDIUM-2] Rounding Dust & Zero-Fee Edge Cases
- **Lines:** 193–195
- **Detail:** `(comp.entryFee * PLATFORM_FEE_BPS) / 10000` uses integer division per entry rather than pool-level accounting, which can cause minor rounding discrepancies across many small entries.
- **Remediation:** Verify that `platformFee + netParticipantPool == participantEntryPool` holds exactly for every entry, and document dust handling explicitly.

### [LOW-1] Missing Emergency Pause & Event Indexing
- **Lines:** 80 (`PlatformFeeCollected` lacks `indexed competitionId`), entire contract lacks `Pausable`.
- **Remediation:** Add OpenZeppelin `Pausable` for emergency incident response and index `competitionId` on all competition events.

---

## Pre-Deployment Gate Checklist
Before any future Base Sepolia testnet or Base mainnet deployment:
1. Remediate all CRITICAL, HIGH, and MEDIUM findings above.
2. Add comprehensive Foundry unit, fuzz, and invariant tests (solvency invariant: `usdc.balanceOf(address(this)) >= sum(userBalances) + sum(unsettledPools) + sum(unclaimedFees)`).
3. Complete an independent smart contract security audit before enabling real-money transactions.
