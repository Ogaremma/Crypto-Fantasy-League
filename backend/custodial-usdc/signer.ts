import 'server-only';

import crypto from 'node:crypto';
import { isAddress } from 'viem';
import { BASE_SEPOLIA_CHAIN_ID, BASE_SEPOLIA_USDC_ADDRESS } from '@/lib/custodial-usdc';

export type SignerMode = 'fail_closed_unconfigured' | 'external_kms_worker' | 'local_deterministic_test';

export interface UsdcTransferSigningRequest {
  idempotencyKey: string;
  chainId: number;
  tokenAddress: `0x${string}`;
  destinationAddress: `0x${string}`;
  amountBaseUnits: bigint;
  withdrawalId: string;
  requestedByUserId: string;
}

export interface SigningPolicyConfig {
  maxSingleWithdrawalBaseUnits: bigint;
  allowedChainId: typeof BASE_SEPOLIA_CHAIN_ID;
  allowedTokenAddress: typeof BASE_SEPOLIA_USDC_ADDRESS;
}

export const DEFAULT_SIGNING_POLICY: SigningPolicyConfig = {
  maxSingleWithdrawalBaseUnits: 1_000_000_000n, // 1,000 USDC testnet cap per tx
  allowedChainId: BASE_SEPOLIA_CHAIN_ID,
  allowedTokenAddress: BASE_SEPOLIA_USDC_ADDRESS,
};

export interface SigningResult {
  accepted: boolean;
  mode: SignerMode;
  broadcastedOnChain: boolean;
  txHash: `0x${string}` | null;
  error: string | null;
}

export interface CustodialSignerAdapter {
  readonly mode: SignerMode;
  healthCheck(): Promise<{ ready: boolean; mode: SignerMode; reason: string }>;
  signAndSubmitUsdcTransfer(request: UsdcTransferSigningRequest): Promise<SigningResult>;
}

export function validateSigningPolicy(
  req: UsdcTransferSigningRequest,
  policy: SigningPolicyConfig = DEFAULT_SIGNING_POLICY
): { allowed: boolean; reason: string | null } {
  if (!req.idempotencyKey || req.idempotencyKey.trim().length < 6) {
    return { allowed: false, reason: 'Signing request requires a non-empty idempotencyKey.' };
  }
  if (req.chainId !== policy.allowedChainId) {
    return {
      allowed: false,
      reason: `Signing policy violation: only Base Sepolia (${policy.allowedChainId}) is permitted.`,
    };
  }
  if (req.tokenAddress.toLowerCase() !== policy.allowedTokenAddress.toLowerCase()) {
    return { allowed: false, reason: 'Signing policy violation: only Base Sepolia native USDC is permitted.' };
  }
  if (!isAddress(req.destinationAddress) || req.destinationAddress.toLowerCase() === '0x0000000000000000000000000000000000000000') {
    return { allowed: false, reason: 'Invalid or zero destination address.' };
  }
  if (req.amountBaseUnits <= 0n) {
    return { allowed: false, reason: 'Transfer amount must be positive.' };
  }
  if (req.amountBaseUnits > policy.maxSingleWithdrawalBaseUnits) {
    return {
      allowed: false,
      reason: `Transfer exceeds single-transaction signing cap (${req.amountBaseUnits} > ${policy.maxSingleWithdrawalBaseUnits}).`,
    };
  }
  return { allowed: true, reason: null };
}

/**
 * Production fail-closed adapter.
 * Never reads private keys from Vercel env vars, Postgres, or browser storage.
 * Fails closed unless an isolated external KMS/HSM/MPC signing worker is explicitly configured.
 */
export class ProductionFailClosedSigner implements CustodialSignerAdapter {
  readonly mode: SignerMode = 'fail_closed_unconfigured';

  async healthCheck() {
    return {
      ready: false,
      mode: this.mode,
      reason:
        'Isolated KMS/HSM/MPC signing worker is not configured. Automated USDC withdrawal signing is disabled (fail-closed).',
    };
  }

  async signAndSubmitUsdcTransfer(request: UsdcTransferSigningRequest): Promise<SigningResult> {
    const policy = validateSigningPolicy(request);
    if (!policy.allowed) {
      return { accepted: false, mode: this.mode, broadcastedOnChain: false, txHash: null, error: policy.reason };
    }
    return {
      accepted: false,
      mode: this.mode,
      broadcastedOnChain: false,
      txHash: null,
      error:
        'SIGNING_INFRASTRUCTURE_NOT_CONFIGURED: Automated signing fails closed until an isolated KMS/HSM/MPC signing worker is provisioned.',
    };
  }
}

/**
 * Local-only deterministic test signer for automated Jest / local verification harnesses.
 * Strictly refuses to operate if NODE_ENV === 'production' and NEVER claims broadcastedOnChain = true.
 */
export class LocalDeterministicTestSigner implements CustodialSignerAdapter {
  readonly mode: SignerMode = 'local_deterministic_test';
  private readonly seenKeys = new Map<string, `0x${string}`>();

  async healthCheck() {
    if (process.env.NODE_ENV === 'production') {
      return { ready: false, mode: this.mode, reason: 'LocalDeterministicTestSigner is forbidden in production.' };
    }
    return { ready: true, mode: this.mode, reason: 'Local deterministic test signer active (non-broadcasting).' };
  }

  async signAndSubmitUsdcTransfer(request: UsdcTransferSigningRequest): Promise<SigningResult> {
    if (process.env.NODE_ENV === 'production') {
      return {
        accepted: false,
        mode: this.mode,
        broadcastedOnChain: false,
        txHash: null,
        error: 'LocalDeterministicTestSigner cannot execute in production.',
      };
    }

    const policy = validateSigningPolicy(request);
    if (!policy.allowed) {
      return { accepted: false, mode: this.mode, broadcastedOnChain: false, txHash: null, error: policy.reason };
    }

    const existing = this.seenKeys.get(request.idempotencyKey);
    if (existing) {
      return { accepted: true, mode: this.mode, broadcastedOnChain: false, txHash: existing, error: null };
    }

    const digest = crypto
      .createHash('sha256')
      .update(`${request.chainId}:${request.withdrawalId}:${request.idempotencyKey}:${request.amountBaseUnits}`)
      .digest('hex');
    const deterministicRef = `0x${digest}` as `0x${string}`;
    this.seenKeys.set(request.idempotencyKey, deterministicRef);

    // Explicitly sets broadcastedOnChain: false so test outputs are NEVER confused with live chain broadcasts.
    return {
      accepted: true,
      mode: this.mode,
      broadcastedOnChain: false,
      txHash: deterministicRef,
      error: null,
    };
  }
}

export function getCustodialSigner(): CustodialSignerAdapter {
  // Always fail closed until an audited external KMS/HSM worker endpoint is provisioned.
  return new ProductionFailClosedSigner();
}
