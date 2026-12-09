# Base Sepolia Custodial USDC Wallet Setup & Test Plan

- **Network:** Base Sepolia ONLY (`chainId: 84532`)
- **Native USDC Contract:** `0x036CbD53842c5426634e7929541eC2318f3dCF7e` (6 decimals)
- **Status:** Local schema, double-entry ledger, deposit verifier, and withdrawal queue implemented; **production migration (`supabase/migrations_pending/20261209000002_base_sepolia_custodial_usdc.sql`) NOT yet applied** and automated signing remains disabled (`ProductionFailClosedSigner`).

---

## 1. User Deposit Experience (No External Wallet Connection Required)
1. Users authenticate exclusively via Supabase Auth (no MetaMask/WalletConnect required in the browser).
2. When enabled, each user receives a unique public Base Sepolia deposit address recorded in `public.usdc_deposit_addresses` (derived via an external KMS/HD `xpub` — **zero private keys stored in Supabase or Vercel**).
3. The user sends Base Sepolia native USDC (`0x036CbD53842c5426634e7929541eC2318f3dCF7e`) from any external wallet or Base Sepolia faucet to their assigned address.
4. Server-side `verifyAndCreditBaseSepoliaDeposit()` queries the Base Sepolia RPC directly (`fetchVerifiedBaseSepoliaUsdcTransfers`), checks `chainId === 84532`, token contract address, `receipt.status === 'success'`, `confirmations >= 12`, recipient match, and `(chain_id, tx_hash, log_index)` replay uniqueness, then atomically posts a balanced double-entry journal (`DEBIT external_chain_settlement` / `CREDIT user_available`).

## 2. Reproducible Base Sepolia Testnet Verification Plan (Pending Approval)
1. Provision a free Base Sepolia RPC endpoint (Alchemy/Infura free tier with `https://sepolia.base.org` fallback).
2. Deploy `CompetitionEscrow.sol` on Base Sepolia (`84532`) with a Safe multisig / hardware Super Admin.
3. Apply `20261209000002_base_sepolia_custodial_usdc.sql` to staging Supabase.
4. Acquire Base Sepolia test ETH + Circle Base Sepolia faucet USDC (`0x036CbD53842c5426634e7929541eC2318f3dCF7e`).
5. Execute end-to-end testnet dry run:
   - Assign test deposit address → send 20 Base Sepolia USDC → verify `>= 12` confirmations → confirm `user_available = 20_000_000`.
   - Replay same `(tx_hash, log_index)` → confirm idempotent no-op (no double credit).
   - Submit withdrawal request with MFA → confirm `user_available` decreases and `withdrawal_pending` increases atomically.
   - Verify failed withdrawal calls `release_usdc_withdrawal_reservation` and restores `user_available`.
   - Run `reconcile_usdc_treasury(onChainBalance)` → confirm `is_solvent = true` and `delta_base_units >= 0`.
