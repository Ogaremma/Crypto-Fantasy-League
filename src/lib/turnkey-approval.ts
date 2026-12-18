'use client';

import { WebauthnStamper } from '@turnkey/webauthn-stamper';
import { getAddress, keccak256, stringToHex, type Address, type Hex } from 'viem';
import { prepareWalletApproval, verifyWalletSignature, type ApprovalRequest } from './base-sepolia-approval';

export type ParticipantBinding = {
  wallet: Address;
  organizationId: string;
  credentialId: string;
  rpId: string;
  authorizationId: string;
  expiresAtMs: number;
};

const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

function checkExpiry(expiresAtMs: number) {
  if (!Number.isSafeInteger(expiresAtMs) || expiresAtMs <= Date.now()) throw new Error('Wallet review expired.');
}

// The UI captures this digest when it displays the server-issued plan. It is
// a change detector. The server must independently enforce single use.
export function prepareParticipantReview(request: ApprovalRequest, binding: ParticipantBinding) {
  if (request.operation.kind === 'approveFunding' || request.operation.kind === 'fund') {
    throw new Error('Funding requires the separate escrow operator.');
  }
  checkExpiry(binding.expiresAtMs);
  const plan = prepareWalletApproval(request);
  if (!uuid.test(binding.organizationId) || !uuid.test(binding.authorizationId) || !binding.rpId ||
      !/^[A-Za-z0-9_-]{1,2048}$/.test(binding.credentialId) || binding.credentialId.length % 4 === 1 ||
      plan.wallet !== getAddress(binding.wallet)) throw new Error('Invalid passkey binding.');
  const reviewDigest = keccak256(stringToHex(JSON.stringify([
    'cfl/participant-review/v1', plan.digest, binding.organizationId, binding.credentialId, binding.rpId,
    binding.authorizationId, binding.expiresAtMs,
  ])));
  return { ...plan, reviewDigest };
}

// Sign-only adapter. No server credential, delegation, wallet export or broadcast.
export async function signWithParticipantPasskey(
  request: ApprovalRequest,
  participant: ParticipantBinding,
  reviewedDigest: Hex,
) {
  const { snapshot, binding } = structuredClone({ snapshot: request, binding: participant });
  if (!window.isSecureContext || window.location.hostname !== binding.rpId) {
    throw new Error('Invalid passkey binding.');
  }
  const { unsigned, reviewDigest, wallet } = prepareParticipantReview(snapshot, binding);
  if (reviewDigest !== reviewedDigest) throw new Error('Transaction changed after review.');
  const payload = JSON.stringify({
    type: 'ACTIVITY_TYPE_SIGN_TRANSACTION_V2', timestampMs: String(Date.now()), organizationId: binding.organizationId,
    parameters: { type: 'TRANSACTION_TYPE_ETHEREUM', signWith: wallet, unsignedTransaction: unsigned.slice(2) },
  });
  const credential = Uint8Array.from(atob(binding.credentialId.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const stamper = new WebauthnStamper({ rpId: binding.rpId, userVerification: 'required', timeout: 60_000,
    allowCredentials: [{ type: 'public-key', id: credential }] });
  const { stampHeaderName, stampHeaderValue } = await stamper.stamp(payload);
  checkExpiry(binding.expiresAtMs);
  const response = await fetch('https://api.turnkey.com/public/v1/submit/sign_transaction', {
    method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
    headers: { 'Content-Type': 'application/json', [stampHeaderName]: stampHeaderValue },
    body: payload, signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error('Wallet authorization failed.');
  const activity = (await response.json().catch(() => null))?.activity;
  const result = activity?.result?.signTransactionResult?.signedTransaction;
  if (activity?.status !== 'ACTIVITY_STATUS_COMPLETED' || activity.organizationId !== binding.organizationId ||
      activity.type !== 'ACTIVITY_TYPE_SIGN_TRANSACTION_V2' || !uuid.test(activity.id) || typeof result !== 'string') {
    throw new Error('Wallet authorization incomplete.');
  }
  const signed = `0x${result.replace(/^0x/, '')}` as Hex;
  const hash = await verifyWalletSignature(snapshot, signed);
  checkExpiry(binding.expiresAtMs);
  return { signed, hash, activityId: activity.id as string };
}
