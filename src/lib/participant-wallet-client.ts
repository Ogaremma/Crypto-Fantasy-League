'use client';

import type { Address, Hex } from 'viem';
import { signWithParticipantPasskey, type ParticipantBinding } from './turnkey-approval';
import type { ApprovalRequest, WalletOperation } from './base-sepolia-approval';

export type ParticipantTxLifecycleStatus = 'idle' | 'pending' | 'confirmed' | 'failed';

export type PreparedParticipantTxResponse = {
  ok: true;
  authorizationId: string;
  request: {
    wallet: Address;
    nonce: number;
    gas: string;
    maxFeePerGas: string;
    maxPriorityFeePerGas: string;
    operation: Record<string, unknown>;
  };
  binding: ParticipantBinding;
  reviewDigest: Hex;
  planDigest: Hex;
};

export type ExecutedParticipantTxResult = {
  authorizationId: string;
  txHash: Hex;
  status: 'pending' | 'confirmed';
  confirmations: number;
  required: number;
};

function toBase64Url(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(str: string): ArrayBuffer {
  const pad = '='.repeat((4 - (str.length % 4)) % 4);
  const raw = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out.buffer;
}

export function deserializeClientApprovalRequest(raw: PreparedParticipantTxResponse['request']): ApprovalRequest {
  const op = raw.operation as Record<string, any>;
  let operation: WalletOperation;
  switch (op.kind) {
    case 'approveEntry':
    case 'enter':
      operation = {
        kind: op.kind,
        competitionId: BigInt(String(op.competitionId)),
        squadId: String(op.squadId),
        amount: BigInt(String(op.amount)),
      };
      break;
    case 'claim':
      operation = {
        kind: 'claim',
        competitionId: BigInt(String(op.competitionId)),
        allocation: BigInt(String(op.allocation)),
        claimable: BigInt(String(op.claimable)),
      };
      break;
    case 'claimAggregate':
      operation = {
        kind: 'claimAggregate',
        competitionIds: (op.competitionIds as string[]).map((c) => BigInt(c)),
        allocations: (op.allocations as string[]).map((a) => BigInt(a)),
        claimable: BigInt(String(op.claimable)),
      };
      break;
    case 'refund':
      operation = {
        kind: 'refund',
        competitionId: BigInt(String(op.competitionId)),
        amount: BigInt(String(op.amount)),
      };
      break;
    case 'withdraw':
      operation = {
        kind: 'withdraw',
        destination: op.destination as Address,
        amount: BigInt(String(op.amount)),
      };
      break;
    default:
      throw new Error('Unsupported transaction operation.');
  }
  return {
    wallet: raw.wallet,
    nonce: Number(raw.nonce),
    gas: BigInt(raw.gas),
    maxFeePerGas: BigInt(raw.maxFeePerGas),
    maxPriorityFeePerGas: BigInt(raw.maxPriorityFeePerGas),
    operation,
  };
}

export async function enrollBrowserPasskey(authenticatorName = 'CFL Base Sepolia Passkey'): Promise<{
  id: string;
  credentialId: string;
  rpId: string;
  authenticatorName: string;
  transports: string[];
  createdAt: string;
}> {
  if (typeof window === 'undefined' || !window.PublicKeyCredential || !navigator.credentials) {
    throw new Error('Passkeys (WebAuthn) are not supported in this browser.');
  }

  const chRes = await fetch('/api/wallet/passkey/challenge', { method: 'POST' });
  const chJson = await chRes.json().catch(() => null);
  if (!chRes.ok || !chJson?.ok) {
    throw new Error(chJson?.error || 'Unable to start passkey registration.');
  }

  const created = (await navigator.credentials.create({
    publicKey: {
      challenge: fromBase64Url(String(chJson.challenge)),
      rp: { id: String(chJson.rp.id), name: String(chJson.rp.name) },
      user: {
        id: fromBase64Url(String(chJson.user.id)),
        name: String(chJson.user.name),
        displayName: String(chJson.user.displayName),
      },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      authenticatorSelection: {
        residentKey: 'preferred',
        userVerification: 'required',
      },
      timeout: 60_000,
      attestation: 'none',
      excludeCredentials: Array.isArray(chJson.excludeCredentials)
        ? chJson.excludeCredentials.map((c: { id: string }) => ({
            type: 'public-key' as const,
            id: fromBase64Url(c.id),
          }))
        : [],
    },
  })) as PublicKeyCredential | null;

  if (!created) throw new Error('Passkey creation was cancelled.');
  const response = created.response as AuthenticatorAttestationResponse;
  const transports = typeof response.getTransports === 'function' ? response.getTransports() : ['internal'];

  const regRes = await fetch('/api/wallet/passkey/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      challengeId: chJson.challengeId,
      authenticatorName,
      attestation: {
        credentialId: toBase64Url(created.rawId),
        clientDataJson: toBase64Url(response.clientDataJSON),
        attestationObject: toBase64Url(response.attestationObject),
        transports,
      },
    }),
  });
  const regJson = await regRes.json().catch(() => null);
  if (!regRes.ok || !regJson?.ok || !regJson.passkey) {
    throw new Error(regJson?.error || 'Unable to save passkey.');
  }
  return regJson.passkey;
}

export async function signBroadcastAndPollParticipantTx(input: {
  passkeyId: string;
  operation:
    | { kind: 'approveEntry' | 'enter' | 'claim' | 'refund'; competitionId: string }
    | { kind: 'claimAggregate' }
    | { kind: 'withdraw'; withdrawalId: string };
  onUpdate?: (_u: { status: ParticipantTxLifecycleStatus; message: string; txHash?: Hex; confirmations?: number; required?: number }) => void;
  maxPollAttempts?: number;
  pollIntervalMs?: number;
}): Promise<ExecutedParticipantTxResult> {
  input.onUpdate?.({ status: 'pending', message: 'Preparing Base Sepolia transaction...' });
  const prepRes = await fetch('/api/wallet/tx/prepare', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ passkeyId: input.passkeyId, operation: input.operation }),
  });
  const prepJson = (await prepRes.json().catch(() => null)) as (PreparedParticipantTxResponse & { error?: string }) | null;
  if (!prepRes.ok || !prepJson?.ok) {
    throw new Error(prepJson?.error || 'Unable to prepare transaction.');
  }

  input.onUpdate?.({ status: 'pending', message: 'Approve transaction with your passkey...' });
  const request = deserializeClientApprovalRequest(prepJson.request);
  const { signed, activityId } = await signWithParticipantPasskey(request, prepJson.binding, prepJson.reviewDigest);

  input.onUpdate?.({ status: 'pending', message: 'Broadcasting signed transaction to Base Sepolia...' });
  const bcastRes = await fetch('/api/wallet/tx/broadcast', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      authorizationId: prepJson.authorizationId,
      signedTransaction: signed,
      turnkeyActivityId: activityId,
    }),
  });
  const bcastJson = await bcastRes.json().catch(() => null);
  if (!bcastRes.ok || !bcastJson?.ok || !bcastJson.txHash) {
    throw new Error(bcastJson?.error || 'Broadcast failed.');
  }

  const txHash = bcastJson.txHash as Hex;
  const required = Number(bcastJson.confirmationsRequired ?? 12);
  input.onUpdate?.({
    status: 'pending',
    txHash,
    confirmations: 0,
    required,
    message: `Transaction pending confirmation (0/${required})...`,
  });

  const maxAttempts = input.maxPollAttempts ?? 15;
  const intervalMs = input.pollIntervalMs ?? 3000;
  let lastConfs = 0;

  for (let i = 0; i < maxAttempts; i++) {
    const confRes = await fetch('/api/wallet/tx/confirm', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ authorizationId: prepJson.authorizationId }),
    });
    const confJson = await confRes.json().catch(() => null);
    if (!confRes.ok || !confJson?.ok) {
      throw new Error(confJson?.error || 'Transaction failed on Base Sepolia.');
    }
    lastConfs = Number(confJson.confirmations ?? 0);
    if (confJson.status === 'confirmed') {
      input.onUpdate?.({
        status: 'confirmed',
        txHash,
        confirmations: lastConfs,
        required,
        message: `Confirmed on Base Sepolia (${lastConfs}/${required} confirmations).`,
      });
      return { authorizationId: prepJson.authorizationId, txHash, status: 'confirmed', confirmations: lastConfs, required };
    }
    input.onUpdate?.({
      status: 'pending',
      txHash,
      confirmations: lastConfs,
      required,
      message: `Waiting for Base Sepolia finality (${lastConfs}/${required} confirmations)...`,
    });
    if (i + 1 < maxAttempts) {
      await new Promise((r) => setTimeout(r, intervalMs));
    }
  }

  return { authorizationId: prepJson.authorizationId, txHash, status: 'pending', confirmations: lastConfs, required };
}

export async function confirmPendingAuthorizationOnce(authorizationId: string): Promise<{
  status: 'pending' | 'confirmed';
  txHash: Hex;
  confirmations: number;
  required: number;
}> {
  const res = await fetch('/api/wallet/tx/confirm', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ authorizationId }),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.ok) {
    throw new Error(json?.error || 'Transaction confirmation failed.');
  }
  return {
    status: json.status,
    txHash: json.txHash as Hex,
    confirmations: Number(json.confirmations ?? 0),
    required: Number(json.required ?? 12),
  };
}
