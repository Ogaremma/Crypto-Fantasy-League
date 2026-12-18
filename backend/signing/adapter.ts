import 'server-only';

import { getEscrowContractAddress } from '@/lib/config';
import { BASE_SEPOLIA_CHAIN_ID } from '@/lib/custodial-usdc';
import type { Address } from 'viem';
import { redactSensitive, validateRelayerTxIntent } from './policy';
import { getIntentByIdempotency } from './intent-store';
import type { IsolatedRelayerSignerAdapter, RelayerTxIntent, RelayerTxResult, SignerRef } from './types';

function blockedResult(intent: RelayerTxIntent, code: string, reason: string): RelayerTxResult {
  return {
    accepted: false,
    broadcasted: false,
    status: 'not_configured',
    txHash: null,
    chainId: BASE_SEPOLIA_CHAIN_ID,
    signerAddress: null,
    idempotencyKey: intent.idempotencyKey,
    errorCode: code,
    errorMessageSafe: redactSensitive(reason) ?? reason,
  };
}

export class FailClosedRelayerSigner implements IsolatedRelayerSignerAdapter {
  readonly mode = 'fail_closed' as const;

  async healthCheck(_input?: { signerRef?: SignerRef }) {
    return {
      ready: false,
      mode: this.mode,
      reason:
        'Isolated signing/relayer is not configured. On-chain signing and broadcasting are fail-closed (disabled).',
      chainId: BASE_SEPOLIA_CHAIN_ID as 84532,
    };
  }

  async resolveSignerAddress(ref: SignerRef): Promise<Address | null> {
    if (ref.kind === 'user_participant') return ref.expectedAddress ?? null;
    // Platform signer addresses are intentionally unresolved until an approved KMS/HSM/MPC worker is configured.
    return null;
  }

  async submitTx(intent: RelayerTxIntent): Promise<RelayerTxResult> {
    const policy = validateRelayerTxIntent(intent);
    if (!policy.allowed) {
      return blockedResult(intent, policy.code ?? 'POLICY_REJECTED', policy.reason ?? 'Policy rejected.');
    }

    // Defense in depth: even valid intents never sign/broadcast in this phase.
    return blockedResult(
      intent,
      'SIGNING_DISABLED',
      'Signing infrastructure is fail-closed. No key access, no signing, no broadcast performed.'
    );
  }

  async getTxStatus(idempotencyKey: string): Promise<RelayerTxResult | null> {
    const row = await getIntentByIdempotency(idempotencyKey);
    if (!row) return null;
    return {
      accepted: row.status !== 'failed' && row.status !== 'blocked',
      broadcasted: row.status === 'submitted' || row.status === 'confirmed',
      status:
        row.status === 'pending'
          ? 'pending'
          : row.status === 'blocked'
            ? 'blocked'
            : row.status === 'submitted'
              ? 'submitted'
              : row.status === 'confirmed'
                ? 'confirmed'
                : row.status === 'failed'
                  ? 'failed'
                  : 'failed',
      txHash: (row.tx_hash as Address | null) ?? null,
      chainId: row.chain_id,
      signerAddress: (row.signer_address as Address | null) ?? null,
      idempotencyKey: row.idempotency_key,
      intentId: row.id,
      errorCode: row.last_error_code ?? undefined,
      errorMessageSafe: redactSensitive(row.last_error_safe) ?? undefined,
    };
  }
}

export function getIsolatedRelayerSigner(): IsolatedRelayerSignerAdapter {
  // Explicitly fail-closed until an approved isolated KMS/HSM/MPC worker is configured.
  return new FailClosedRelayerSigner();
}

export function getSigningReadinessSummary() {
  const escrow = getEscrowContractAddress();
  return {
    mode: 'fail_closed' as const,
    chainId: BASE_SEPOLIA_CHAIN_ID,
    escrowConfigured: Boolean(escrow),
    signingEnabled: false,
    broadcastEnabled: false,
    providerConfigured: false,
  };
}
