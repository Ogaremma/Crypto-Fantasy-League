# Crypto Fantasy League - In-App Wallet Architecture (Base Sepolia Update)

- **Product rule:** No MetaMask/WalletConnect/Coinbase/external wallet connect. Supabase Auth is the only identity.
- **Chain:** Base Sepolia only (`84532`). Native USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e` (6 decimals).
- **Swaps:** disabled.
- **Paid services:** none activated.

## 0. Decision Status

- **Current release state:** receive-only wallets and fail-closed signing. No real paid transaction can be submitted by the application yet.
- **Recommended participant signer:** Turnkey passkey-authorized wallets, subject to explicit provider approval, organization setup, policy review and Base Sepolia pilot verification.
- **Recommended operator signer:** a separate Turnkey/KMS/HSM-controlled platform signer for escrow admin, settler and treasury roles. Participant wallets must never hold these roles.
- **Why Turnkey is the current recommendation:** it supports passkey stamping, provider-managed key references, transaction signing, Base Sepolia/EVM workflows and no private key in the application. Its published pay-as-you-go pricing is 25 free signatures/month, then $0.10/signature, with separate broadcast fees. This is suitable for a small pilot, but it is not yet approved or activated.
- **Alternative:** Privy is viable for embedded user wallets and reports 50,000 free monthly signatures on its Developer plan, but it introduces a second wallet/authentication integration alongside Supabase and its custodial/embedded-wallet controls require a separate review. It is not the selected path for this release.
- Pricing references checked for this comparison: [Turnkey pricing](https://www.turnkey.com/pricing) and [Privy pricing](https://www.privy.io/pricing). Provider prices and plan limits can change; recheck and obtain approval before activation.

## 1. Current Implemented State (safe)
- Every user gets a 1:1 `wallet_accounts` row (Base Sepolia). 
- **Receive/deposit addresses** are derived from public `WALLET_HD_XPUB` (`m/44'/60'/0'/0/index`) when configured (`hd_xpub_ledger`). Public-key-only derivation; rejects `xprv/tprv`.
- Provisioning is idempotent and never replaces an existing ready address silently.
- **Signing is fail-closed.** `ProductionFailClosedSigner` / `FailClosedRelayerSigner` refuse all signing/broadcasting.
- Custodial USDC ledger + deposit watcher + escrow verifier exist as code; pending migrations are local-staging only.

## 2. Critical Limitation (explicit)
**xpub-derived wallets are RECEIVE-ONLY.** They cannot sign EVM transactions because no private key exists in app/DB/Vercel. Therefore they cannot execute:
- user `enterCompetition` / `enterCompetitionWithStake` (escrow pulls from `msg.sender`)
- user ERC20 approvals
- withdrawals
- admin escrow txs

Do **not** pretend xpub wallets are signable. Do **not** generate/store raw private keys.

## 3. Target Signable Wallet Model (approved design, not activated)
- Keep Supabase Auth user as owner of wallet record.
- Add provider-managed signable wallet per user (KMS/HSM/MPC) with stored public refs only: `provider`, `provider_wallet_id`, `key_ref`, `key_version`, `address`, `signing_enabled`.
- Isolated relayer/worker uses provider adapter to sign; app server never signs.
- Platform operator signers (separate keys/refs) hold escrow roles (`COMPETITION_ADMIN_ROLE`, `SETTLER_ROLE`, `DEFAULT_ADMIN_ROLE`, `PAUSER_ROLE`).

### Participant authorization and accounting

1. Bind the Supabase user to one provider wallet and a verified Base Sepolia address. Require recent MFA and explicit consent for the specific action, competition, maximum USDC amount, token, contract and expiry. Store a single-use authorization ID and provider request ID with each intent.
2. Reserve the participant stake once. Obtain an exact allowance for the existing escrow, then enter from that same participant address before the deadline. Match the confirmed entry event to the reservation and locked squad. Hold uncertain transfers for reconciliation by hash.
3. Use separate operator authority for funding and settlement. Verify the sealed batch hash and every allocation. The user wallet must authorize `claimPrize`. Match the claim receipt to the intended allocation and exclude the same incoming transfer from ordinary deposit credit. Reconcile multiple outstanding claims before enabling aggregate claims.
4. Use one source of spendable funds. A user-controlled token balance cannot also back an independent treasury withdrawal. Reconcile each participant balance, escrow, treasury and outstanding reservation against custody before enabling withdrawals. Require an approved gas funding policy and a provider capable of enforcing the authorization above.

### Participant transaction approval implemented offline

The Base Sepolia approval module now constructs only the known USDC and CompetitionEscrow calls and verifies the resulting EIP-1559 signature before any broadcast. The verification binds chain ID, nonce, gas caps, recipient, calldata, wallet address and the low-s transaction signature. The review digest additionally binds the operation kind, competition ID, locked squad UUID, claim allocation, destination and authorization expiry. This matters because `approve(...)` and `claimPrize()` calldata do not contain all of the application context shown to the user.

The Turnkey browser adapter is sign-only. It requires secure context, the configured relying-party ID, an allow-listed credential, a UUID authorization ID, a non-expired review and explicit WebAuthn user verification. It checks the returned activity organization, activity type, completed status, activity ID and signed transaction before returning the signature. It does not broadcast, export keys or accept a server credential.

The server must still issue a single-use authorization record and mark it consumed atomically. A client-side digest is a change detector, not an authorization database.

The disabled withdrawal Worker handles treasury transfers only. No hosted participant adapter or authorized escrow operator is configured. Existing deposit addresses require explicit migration and balance reconciliation before switching providers.

## 4. Migration Requirements (future, approval required)
- Introduce provider-managed signable wallets without replacing existing deposit addresses silently.
- Migration path options (to be chosen before activation):
  1. Provision new provider-managed address per user and migrate funds/balances with explicit user-visible process.
  2. Import/migrate controlled key material only inside approved HSM/KMS boundary (never app DB) if provider supports it.
- Preserve 1:1 user binding, address uniqueness, audit trail, and reconciliation.
- Keep receive-only mode until signable wallet is verified on Base Sepolia.

## 5. Provider Notes (no assumptions)
- No provider has been activated. No automatic Supabase-auth wallet provisioning is assumed.
- Turnkey is the recommended pilot provider, pending explicit approval and validation.
- Privy, CDP Server, AWS KMS and GCP KMS remain alternatives requiring their own integration and operational review.

## 6. Shortest Path to One Real Competition

1. Approve the provider and create a dedicated non-production organization. Configure Base Sepolia only, passkey credentials, transaction policies, webhooks and an isolated operator worker. Do not put provider secrets in `.env.local` or browser code.
2. Provision one provider-managed participant wallet per pilot user while preserving existing xpub deposit addresses as receive-only. Store only provider IDs, public address, key version and signing state in `wallet_accounts`.
3. Fund the participant wallets with Base Sepolia ETH for gas, or approve a provider gas-sponsorship policy. Fund the platform escrow-admin and settler wallets separately. Confirm the deployed contract roles and native USDC address before any transfer.
4. Run the exact flow with a small test competition: create competition, open registration, reserve the application stake, request participant approval for USDC `approve`, request participant approval for `enterCompetitionWithStake`, verify receipts and `CompetitionEntered`, then close and complete the competition.
5. Finalize the immutable scoring snapshot and payout approval. Use the separate settler signer for `settleCompetition`; reject payout totals above the on-chain available pool and resolve cutoff ties before signing.
6. For a winner, read the on-chain aggregate `claimablePrizes` and require it to equal the reconciled outstanding claim amount before requesting the participant's `claimPrize` signature. Verify `PrizeClaimed`, then credit the custodial ledger exactly once.
7. Test cancellation/refund and one withdrawal only after solvency reconciliation, MFA, destination validation, operator policy and receipt finality checks pass. Keep all other users and production money disabled until the complete pilot is reconciled.

The remaining blockers are provider approval/configuration, authorized signer role assignment, gas funding, pending migration application in a non-production Supabase project, and the unresolved exact payout policy for the ten-player regression example. The deployed escrow does not need to be replaced.
