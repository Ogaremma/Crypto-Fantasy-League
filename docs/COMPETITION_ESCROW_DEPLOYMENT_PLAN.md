# Base Sepolia CompetitionEscrow Security Report & Deployment Plan

- **Contract:** `contracts/src/CompetitionEscrow.sol`
- **Target Network:** Base Sepolia (Chain ID `84532`) ONLY
- **USDC Token:** `0x036CbD53842c5426634e7929541eC2318f3dCF7e` (6 decimals)
- **Deployment Status:** **NOT DEPLOYED** (pending review & approval)

---

## 1. Security Remediation Summary (vs. Prototype `CompetitionManager.sol`)
- **OpenZeppelin Security Primitives:** Inherits `AccessControl`, `ReentrancyGuard`, `Pausable`, and uses `SafeERC20` (`safeTransferFrom` / `safeTransfer`).
- **Role Separation:** Distinct `DEFAULT_ADMIN_ROLE` (Super Admin), `COMPETITION_ADMIN_ROLE`, `SETTLER_ROLE`, and `PAUSER_ROLE`.
- **No Arbitrary Admin Theft:** No function exists for admins to sweep or withdraw user/escrowed prize funds. Admin contributions can only be reclaimed by the contributing admin if a competition is `Cancelled`.
- **No ETH/USDC Mixing:** No `payable` / `receive()` functions; strictly ERC-20 USDC.
- **Fee Policy:** 0% fee on USDC deposits and no extra entry surcharge; 5% platform fee (`500 bps`) applies to **total gross competition funding** (`participantEntryPool + adminPrizePool`), including admin-funded free-to-play competitions, leaving 95% for prizes. Platform fees are claimable only after `Status.Settled` and are zeroed (`0%` retained) on cancellation.
- **One-Shot Pull-Based Settlement:** `settleCompetition` verifies every winner is a registered participant (`hasEntered`), rejects duplicate winners, enforces `total <= netParticipantPool + adminPrizePool`, marks `Settled` permanently, and credits `claimablePrizes` for pull-based `claimPrize()`.
- **100% Cancellation Refunds:** `cancelCompetition` unlocks pull-based `claimRefund` returning `100%` of `entryFee` (including the withheld 5% fee).

## 2. Proposed Base Sepolia Deployment Plan (Requires Approval)
1. Provision a dedicated Base Sepolia multisig (Safe) or hardware-wallet Super Admin address (`_superAdmin`) and a separate `platformFeeRecipient`.
2. Deploy `CompetitionEscrow(0x036CbD53842c5426634e7929541eC2318f3dCF7e, feeRecipient, superAdmin)` on Base Sepolia (`84532`) via Foundry script and verify source on BaseScan Sepolia.
3. Run end-to-end Base Sepolia testnet dry run (entry, admin prize contribution, settlement, tie-split claim, fee claim, cancellation refund, pause/unpause).
4. Complete external security review before ever considering Base Mainnet.
