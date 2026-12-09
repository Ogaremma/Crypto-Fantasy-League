# Isolated Secure Signing Worker Specification

- **Code Reference:** `backend/custodial-usdc/signer.ts`
- **Current Production State:** **`ProductionFailClosedSigner` (FAIL-CLOSED / DISABLED)**

---

## 1. Why Vercel Serverless Functions Cannot Hold Signing Keys
- Vercel serverless functions share runtime infrastructure, lack HSM/enclave key isolation, and expose environment variables to any compromised dependency or build/runtime leak.
- Storing raw private keys in Supabase Postgres, `.env.local`, Vercel env vars, or browser storage is **strictly prohibited**.

## 2. Signing Worker Architecture
1. **Isolated Worker Boundary:** Runs as a dedicated backend worker (separate VPC/container or managed KMS/MPC signer) polling `public.usdc_withdrawals WHERE status = 'queued'`.
2. **KMS / HSM / MPC Signing Adapter:**
   - **Recommended Low-Cost Option:** AWS KMS (`ECC_SECG_P256K1` asymmetric signing key, ~$1/key/month + tiny per-sign API cost) or GCP Cloud KMS HSM.
   - **Managed Alternative:** Turnkey or Privy Server Wallets (paid production tiers).
   - **Free Testnet Manual Alternative:** Gnosis Safe multisig on Base Sepolia (human approval per batch — zero automated key risk).
3. **Mandatory Signing Policy (`validateSigningPolicy`):**
   - Chain ID MUST equal `84532` (Base Sepolia only; Base Mainnet `8453` rejected).
   - Token contract MUST equal `0x036CbD53842c5426634e7929541eC2318f3dCF7e`.
   - Zero-address destinations rejected; single-tx cap enforced (`1,000 USDC` default testnet cap).
   - Idempotency key required; duplicate requests never sign twice.
   - MFA verification (`mfa_verified = true`) required on every withdrawal row.
4. **Failure & Recovery:**
   - If broadcast fails pre-chain or reverts permanently on-chain, call `release_usdc_withdrawal_reservation(withdrawal_id, reason)` to restore `user_available`.
   - If confirmed on-chain (`status = 1`, `>= 12` confirmations), call `confirm_usdc_withdrawal(withdrawal_id, tx_hash)`.
   - Run `reconcile_usdc_treasury(onChainBalance)` continuously; if `is_solvent = false`, trip circuit breaker immediately.
