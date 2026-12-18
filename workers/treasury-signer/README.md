# Hosted treasury signer (Cloudflare Worker)

Serverless signer for **platform treasury USDC withdrawals only** on Base Sepolia
(chain ID `84532`, canonical USDC `0x036CbD53842c5426634e7929541eC2318f3dCF7e`).

It is deliberately narrow. It signs `usdc_transfer` intents whose
`signer_ref_kind` is `platform_treasury`, refuses escrow admin operations and
`user_participant` signers, and never touches user wallets or mainnet.

## Safety model

- `TREASURY_WORKER_ENABLED` must be the exact string `"true"`; anything else
  disables `POST /run` and the cron run entirely.
- `TREASURY_WORKER_PAUSE=1` is an immediate kill switch.
- `SUPABASE_URL` and `BASE_SEPOLIA_RPC_URL` must be HTTPS and non-local.
- `TREASURY_ADDRESS` must match the address derived from `TREASURY_PRIVATE_KEY`.
- `POST /run` requires HMAC-SHA256 over `${timestamp}.${nonce}.${body}` with
  `TREASURY_WORKER_HMAC_SECRET`. Clock skew is limited to 300 seconds.
- Policy validates chain, USDC target/token, `function_name=transfer`, argument
  and amount consistency, and the linked `related_withdrawal_id` row (status
  `signing_disabled` or `queued`, matching destination/amount/chain).
- Per-withdrawal cap: `MAX_SINGLE_WITHDRAWAL_BASE_UNITS` (absolute ceiling
  `1_000_000_000` base units = 1,000 USDC).
- `REQUIRED_CONFIRMATIONS` defaults to 12. The exact treasury→recipient USDC
  `Transfer` event is verified before the withdrawal is finalized once.
- The worker binds the signed transaction hash and nonce to the reservation before broadcast.
  It stores no signed bytes. A retry checks the original receipt. A lost ledger response
  reuses the committed journal. A confirmed revert allows release after at least 12 confirmations.
- A crash between binding and broadcast can leave an unmined hash. A missing receipt or
  mismatched event keeps funds reserved. Pause the worker, reconcile the bound hash,
  signer nonce, canonical USDC logs and journal, and document the outcome. There is no
  automatic replacement or release for an unresolved hash. A reviewed recovery process
  for permanently missing transactions is still needed before hosted activation.

## Prerequisites

Apply migrations in canonical order before enabling the worker. The harmonization
migration must ship with the five-tier migration:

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

The database constrains `chain_tx_intents.chain_id = 84532` and
`confirmations_required >= 12`.

## Variables (`wrangler.toml`)

| Name | Example | Notes |
|---|---|---|
| `TREASURY_WORKER_ENABLED` | `"false"` | Must be `"true"` to sign |
| `TREASURY_WORKER_PAUSE` | `""` | `1` pauses everything |
| `REQUIRED_CONFIRMATIONS` | `"12"` | Minimum 12 |
| `MAX_SINGLE_WITHDRAWAL_BASE_UNITS` | `"1000000000"` | Cannot exceed 1,000 USDC |
| `TREASURY_WORKER_ID` | `treasury-signer-v1` | Worker lease identity |
| `LEASE_SECONDS` | `60` | Claim duration |
| `MAX_BATCH` | `5` | Intents per run |

## Secrets (`wrangler secret put`)

| Name | Purpose |
|---|---|
| `TREASURY_PRIVATE_KEY` | Dedicated treasury signing credential, Worker only |
| `TREASURY_ADDRESS` | Must equal the key's derived address |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role for ledger RPCs |
| `TREASURY_WORKER_HMAC_SECRET` | Shared secret for `POST /run` |
| `BASE_SEPOLIA_RPC_URL` | HTTPS endpoint, potentially credentialed |
| `SUPABASE_URL` | Target project HTTPS origin |

Keep worker credentials in the worker secret store. The chain and token are fixed in code.

## Deploy (requires explicit approval)

```sh
npx wrangler deploy -c workers/treasury-signer/wrangler.toml
npx wrangler secret put TREASURY_PRIVATE_KEY -c workers/treasury-signer/wrangler.toml
npx wrangler secret put TREASURY_ADDRESS -c workers/treasury-signer/wrangler.toml
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY -c workers/treasury-signer/wrangler.toml
npx wrangler secret put TREASURY_WORKER_HMAC_SECRET -c workers/treasury-signer/wrangler.toml
npx wrangler secret put SUPABASE_URL -c workers/treasury-signer/wrangler.toml
npx wrangler secret put BASE_SEPOLIA_RPC_URL -c workers/treasury-signer/wrangler.toml
```

Start with `TREASURY_WORKER_ENABLED="false"`, verify `GET /health`, then enable.
Rollback: set `TREASURY_WORKER_PAUSE="1"` (or disable the flag), redeploy the
previous version, and rotate `TREASURY_WORKER_HMAC_SECRET` if it may be exposed.

## Manual trigger

```sh
BODY='{}'
TS=$(date +%s)
NONCE=$(openssl rand -hex 16)
SIG=$(printf '%s.%s.%s' "$TS" "$NONCE" "$BODY" | node -e "const h=require('node:crypto').createHmac('sha256',process.env.TREASURY_WORKER_HMAC_SECRET);process.stdin.on('data',d=>h.update(d)).on('end',()=>console.log(h.digest('hex')))" )
curl -sS -X POST "$WORKER_URL/run" \
  -H 'content-type: application/json' \
  -H "x-treasury-timestamp: $TS" \
  -H "x-treasury-nonce: $NONCE" \
  -H "x-treasury-signature: $SIG" \
  --data "$BODY"
```

## Local verification

```sh
npx jest workers/treasury-signer/src --runInBand
npx --yes tsx scripts/hosted-treasury-signer-anvil-smoke.mjs
```

The smoke starts a loopback Anvil on chain 84532, etches test USDC, and proves
transfer/reconciliation/replay/tamper/cap behavior. It is not Base Sepolia
evidence; only a broadcast on the real testnet can establish that.
