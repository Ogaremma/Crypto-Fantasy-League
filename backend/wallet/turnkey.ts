import 'server-only';

import crypto from 'node:crypto';
import { isAddress } from 'viem';

export type TurnkeyWalletProvision = {
  provider: 'turnkey';
  subOrganizationId: string;
  walletId: string;
  walletAccountId: string;
  address: `0x${string}`;
  keyVersion: string | null;
  rootUserIds?: string[];
};

export type TurnkeyConfig = {
  organizationId: string;
  apiPublicKey: string;
  apiPrivateKey: string;
  baseUrl: string;
  defaultCurve: 'CURVE_SECP256K1';
  defaultPath: string;
  signLimitPerMonth: number;
};

type TurnkeyP256ApiKey = {
  publicKeyCompressedHex: string;
  privateKey: crypto.KeyObject;
};

function normalizeHex(value: string): string {
  return value.trim().replace(/^0x/i, '').toLowerCase();
}

function isHex(value: string): boolean {
  return /^[a-fA-F0-9]+$/.test(value);
}

function base64UrlEncode(buf: Uint8Array): string {
  return Buffer.from(buf).toString('base64url');
}

function normalizeTurnkeyPublicKey(value: string): string {
  const hex = normalizeHex(value);
  if (!isHex(hex) || hex.length !== 66 || !/^0[23]/.test(hex)) {
    throw new Error('TURNKEY_API_PUBLIC_KEY must be a compressed P-256 hex public key.');
  }
  return hex;
}

export function parseTurnkeyP256ApiPrivateKey(apiPrivateKey: string): TurnkeyP256ApiKey {
  const raw = apiPrivateKey.trim();
  if (!raw) throw new Error('TURNKEY_API_PRIVATE_KEY is required.');

  if (raw.includes('BEGIN PRIVATE KEY')) {
    const keyObject = crypto.createPrivateKey(raw);
    if (keyObject.asymmetricKeyType !== 'ec') {
      throw new Error('TURNKEY_API_PRIVATE_KEY must be a P-256 EC private key.');
    }
    const jwk = keyObject.export({ format: 'jwk' }) as crypto.JsonWebKey;
    if (jwk.crv !== 'P-256' || typeof jwk.x !== 'string' || typeof jwk.y !== 'string') {
      throw new Error('TURNKEY_API_PRIVATE_KEY must be a P-256 EC private key.');
    }
    const x = Buffer.from(jwk.x, 'base64url');
    const y = Buffer.from(jwk.y, 'base64url');
    if (x.length !== 32 || y.length !== 32) {
      throw new Error('TURNKEY_API_PRIVATE_KEY must be a P-256 EC private key.');
    }
    const prefix = (y[y.length - 1] & 1) === 0 ? 0x02 : 0x03;
    const publicKeyCompressedHex = Buffer.concat([Buffer.from([prefix]), x]).toString('hex');
    return { publicKeyCompressedHex, privateKey: keyObject };
  }

  const hex = normalizeHex(raw);
  if (!isHex(hex) || hex.length !== 64) {
    throw new Error('TURNKEY_API_PRIVATE_KEY must be a PKCS8 PEM or 32-byte hex P-256 private key.');
  }

  const privateBytes = Buffer.from(hex, 'hex');
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.setPrivateKey(privateBytes);
  const publicUncompressed = Buffer.from(ecdh.getPublicKey(undefined, 'uncompressed')); // 65 bytes: 04 || x || y
  const publicCompressed = Buffer.from(ecdh.getPublicKey(undefined, 'compressed')); // 33 bytes
  if (publicUncompressed.length !== 65 || publicUncompressed[0] !== 0x04) {
    throw new Error('TURNKEY_API_PRIVATE_KEY is not a valid P-256 private key.');
  }
  const x = publicUncompressed.subarray(1, 33);
  const y = publicUncompressed.subarray(33, 65);
  const privateKey = crypto.createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: base64UrlEncode(privateBytes),
      x: base64UrlEncode(x),
      y: base64UrlEncode(y),
    },
    format: 'jwk',
  });

  return { publicKeyCompressedHex: publicCompressed.toString('hex'), privateKey };
}

export function resolveTurnkeyApiKeyPair(input: { apiPublicKey: string; apiPrivateKey: string }): {
  publicKeyCompressedHex: string;
  privateKey: crypto.KeyObject;
} {
  const configuredPublicKey = normalizeTurnkeyPublicKey(input.apiPublicKey);
  const parsed = parseTurnkeyP256ApiPrivateKey(input.apiPrivateKey);
  if (parsed.publicKeyCompressedHex !== configuredPublicKey) {
    throw new Error('TURNKEY_API_PUBLIC_KEY does not match TURNKEY_API_PRIVATE_KEY.');
  }
  return { publicKeyCompressedHex: configuredPublicKey, privateKey: parsed.privateKey };
}

export function getTurnkeyConfig(env: NodeJS.ProcessEnv = process.env): TurnkeyConfig | null {
  const organizationId = env.TURNKEY_ORGANIZATION_ID?.trim();
  const apiPublicKey = env.TURNKEY_API_PUBLIC_KEY?.trim();
  const apiPrivateKey = env.TURNKEY_API_PRIVATE_KEY?.trim();
  if (!organizationId || !apiPublicKey || !apiPrivateKey) return null;
  const limit = Number(env.TURNKEY_MAX_SIGNATURES_PER_MONTH ?? '25');
  return {
    organizationId,
    apiPublicKey,
    apiPrivateKey,
    baseUrl: (env.TURNKEY_API_BASE_URL || 'https://api.turnkey.com').trim().replace(/\/$/, ''),
    defaultCurve: 'CURVE_SECP256K1',
    defaultPath: (env.TURNKEY_DEFAULT_WALLET_PATH || "m/44'/60'/0'/0/0").trim(),
    signLimitPerMonth: Number.isFinite(limit) && limit >= 0 ? Math.floor(limit) : 25,
  };
}

export function isTurnkeyConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return getTurnkeyConfig(env) !== null;
}

export function assertTurnkeyNeverForBroadcastService(): void {
  // Guardrail: product decision forbids Turnkey Transaction Management / pay-per-broadcast.
  // This code only calls signing endpoints and local RPC broadcast.
}

export function buildTurnkeyStamp(payload: string, apiPublicKey: string, apiPrivateKey: string): string {
  // Turnkey API key stamps sign the exact JSON-encoded POST body with P-256/SHA-256.
  // Signature is DER-encoded, hex-encoded; stamp is JSON then base64url-encoded.
  const keyPair = resolveTurnkeyApiKeyPair({ apiPublicKey, apiPrivateKey });
  const signature = crypto.sign('sha256', Buffer.from(payload, 'utf8'), {
    key: keyPair.privateKey,
    dsaEncoding: 'der',
  });
  const stamp = {
    publicKey: keyPair.publicKeyCompressedHex,
    scheme: 'SIGNATURE_SCHEME_TK_API_P256',
    signature: signature.toString('hex'),
  };
  return Buffer.from(JSON.stringify(stamp), 'utf8').toString('base64url');
}

async function turnkeyPost<T>(cfg: TurnkeyConfig, path: string, body: Record<string, unknown>): Promise<T> {
  assertTurnkeyNeverForBroadcastService();
  const payload = JSON.stringify(body);
  const stamp = buildTurnkeyStamp(payload, cfg.apiPublicKey, cfg.apiPrivateKey);
  const res = await fetch(`${cfg.baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Stamp': stamp },
    body: payload,
  });
  const text = await res.text();
  let json: any = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* ignore */ }
  if (!res.ok) {
    const msg = json?.message || json?.error || `Turnkey API ${res.status}`;
    throw new Error(msg);
  }
  return json as T;
}

export async function turnkeyWhoAmI(input: {
  cfg: TurnkeyConfig;
  organizationId?: string;
}): Promise<{ organizationId: string; organizationName: string; userId: string; username: string }> {
  const body = { organizationId: input.organizationId ?? input.cfg.organizationId };
  const out = await turnkeyPost<any>(input.cfg, '/public/v1/query/whoami', body);
  const organizationId = String(out?.organizationId || '');
  const organizationName = String(out?.organizationName || '');
  const userId = String(out?.userId || '');
  const username = String(out?.username || '');
  if (!organizationId || !userId) throw new Error('Turnkey whoami returned incomplete identity data.');
  return { organizationId, organizationName, userId, username };
}

export type TurnkeyRootUserParams = {
  userName: string;
  apiKeys: Array<{
    apiKeyName: string;
    publicKey: string;
    curveType: 'API_KEY_CURVE_P256';
  }>;
  authenticators?: unknown[];
  oauthProviders?: unknown[];
};

export async function turnkeyCreateSubOrganizationAndWallet(input: {
  cfg: TurnkeyConfig;
  userId: string;
  email?: string | null;
  label?: string;
  walletName?: string;
  rootUsers?: TurnkeyRootUserParams[];
  rootQuorumThreshold?: number;
}): Promise<TurnkeyWalletProvision> {
  // Non-custodial path requires OIDC proof; this server-side provisioning path is only for
  // explicitly approved custodial/bootstrap mode where API key stays server-side and policies are restrictive.
  const rootUsers = input.rootUsers ?? [];
  const rootQuorumThreshold = input.rootQuorumThreshold ?? 1;
  if (rootUsers.length === 0) throw new Error('TURNKEY_ROOT_USERS_REQUIRED');
  if (!Number.isInteger(rootQuorumThreshold) || rootQuorumThreshold < 1 || rootQuorumThreshold > rootUsers.length) {
    throw new Error('TURNKEY_ROOT_QUORUM_INVALID');
  }
  const subOrganizationName = input.label || `cfl-${input.userId.slice(0, 8)}`;
  const body = {
    type: 'ACTIVITY_TYPE_CREATE_SUB_ORGANIZATION_V8',
    timestampMs: String(Date.now()),
    organizationId: input.cfg.organizationId,
    parameters: {
      subOrganizationName,
      rootQuorumThreshold,
      rootUsers: rootUsers.map((user) => ({
        userName: user.userName,
        apiKeys: user.apiKeys,
        authenticators: user.authenticators ?? [],
        oauthProviders: user.oauthProviders ?? [],
      })),
      wallet: {
        walletName: input.walletName || `cfl-wallet-${input.userId.slice(0, 8)}`,
        accounts: [
          {
            curve: input.cfg.defaultCurve,
            pathFormat: 'PATH_FORMAT_BIP32',
            path: input.cfg.defaultPath,
            addressFormat: 'ADDRESS_FORMAT_ETHEREUM',
          },
        ],
      },
    },
  };

  const out = await turnkeyPost<any>(input.cfg, '/public/v1/submit/create_sub_organization', body);
  const result = out?.activity?.result?.createSubOrganizationResultV9 ?? out?.result?.createSubOrganizationResultV9;
  const subOrganizationId = String(result?.subOrganizationId || '');
  const wallet = result?.wallet;
  const walletId = String(wallet?.walletId || '');
  const rootUserIds = Array.isArray(result?.rootUserIds) ? result.rootUserIds.map((v: unknown) => String(v)).filter(Boolean) : [];

  // V9 shape: wallet.addresses is string[]; older/internal shapes may return wallet.accounts objects.
  const firstAddress = Array.isArray(wallet?.addresses) ? wallet.addresses[0] : undefined;
  const firstAccount = Array.isArray(wallet?.accounts) ? wallet.accounts[0] : undefined;
  const address = String(
    (typeof firstAddress === 'string' ? firstAddress : firstAddress?.address) ||
      (typeof firstAccount === 'string' ? firstAccount : firstAccount?.address) ||
      ''
  );
  const walletAccountId = String(
    (typeof firstAddress === 'object' && firstAddress ? (firstAddress.walletAccountId || firstAddress.addressId) : '') ||
      (typeof firstAccount === 'object' && firstAccount ? (firstAccount.walletAccountId || firstAccount.addressId) : '') ||
      ''
  );

  if (!subOrganizationId || !walletId || !isAddress(address)) {
    throw new Error('Turnkey provisioning returned incomplete wallet data.');
  }
  return {
    provider: 'turnkey',
    subOrganizationId,
    walletId,
    walletAccountId,
    address: address as `0x${string}`,
    keyVersion: null,
    rootUserIds,
  };
}

export async function turnkeySignRawPayload(input: {
  cfg: TurnkeyConfig;
  organizationId: string;
  signWith: string; // address or private key id
  payload: string; // hex
  encoding: 'PAYLOAD_ENCODING_HEXADECIMAL';
  hashFunction: 'HASH_FUNCTION_NO_OP' | 'HASH_FUNCTION_KECCAK256';
}): Promise<{ r: string; s: string; v: string; signature: string; activityId: string | null }> {
  assertTurnkeyNeverForBroadcastService();
  const body = {
    type: 'ACTIVITY_TYPE_SIGN_RAW_PAYLOAD_V2',
    timestampMs: String(Date.now()),
    organizationId: input.organizationId,
    parameters: {
      signWith: input.signWith,
      payload: input.payload,
      encoding: input.encoding,
      hashFunction: input.hashFunction,
    },
  };
  const out = await turnkeyPost<any>(input.cfg, '/public/v1/submit/sign_raw_payload', body);
  const result = out?.activity?.result?.signRawPayloadResult ?? out?.result?.signRawPayloadResult;
  const r = String(result?.r || '');
  const s = String(result?.s || '');
  const v = String(result?.v || '');
  if (!/^0x?[a-fA-F0-9]+$/.test(r) || !/^0x?[a-fA-F0-9]+$/.test(s) || !/^0x?[a-fA-F0-9]+$/.test(v)) {
    throw new Error('Turnkey signing returned incomplete signature.');
  }
  return {
    r: r.startsWith('0x') ? r : `0x${r}`,
    s: s.startsWith('0x') ? s : `0x${s}`,
    v: v.startsWith('0x') ? v : `0x${v}`,
    signature: `${r.startsWith('0x') ? r : `0x${r}`}${(s.startsWith('0x') ? s.slice(2) : s)}${(v.startsWith('0x') ? v.slice(2) : v)}`,
    activityId: out?.activity?.id ?? null,
  };
}

export type TurnkeyAuthenticatorTransport =
  | 'AUTHENTICATOR_TRANSPORT_BLE'
  | 'AUTHENTICATOR_TRANSPORT_INTERNAL'
  | 'AUTHENTICATOR_TRANSPORT_NFC'
  | 'AUTHENTICATOR_TRANSPORT_USB'
  | 'AUTHENTICATOR_TRANSPORT_HYBRID';

export type TurnkeyAttestation = {
  credentialId: string;
  clientDataJson: string;
  attestationObject: string;
  transports: TurnkeyAuthenticatorTransport[];
};

export async function turnkeyListUsers(input: {
  cfg: TurnkeyConfig;
  organizationId: string;
}): Promise<Array<{ userId: string; userName: string }>> {
  const out = await turnkeyPost<any>(input.cfg, '/public/v1/query/list_users', {
    organizationId: input.organizationId,
  });
  const users = Array.isArray(out?.users) ? out.users : [];
  return users
    .map((u: any) => ({ userId: String(u?.userId || ''), userName: String(u?.userName || '') }))
    .filter((u: { userId: string }) => Boolean(u.userId));
}

export async function turnkeyCreateAuthenticators(input: {
  cfg: TurnkeyConfig;
  organizationId: string;
  turnkeyUserId: string;
  authenticatorName: string;
  challenge: string;
  attestation: TurnkeyAttestation;
}): Promise<{ authenticatorId: string; activityId: string | null }> {
  const body = {
    type: 'ACTIVITY_TYPE_CREATE_AUTHENTICATORS_V2',
    timestampMs: String(Date.now()),
    organizationId: input.organizationId,
    parameters: {
      userId: input.turnkeyUserId,
      authenticators: [
        {
          authenticatorName: input.authenticatorName,
          challenge: input.challenge,
          attestation: {
            credentialId: input.attestation.credentialId,
            clientDataJson: input.attestation.clientDataJson,
            attestationObject: input.attestation.attestationObject,
            transports: input.attestation.transports,
          },
        },
      ],
    },
  };
  const out = await turnkeyPost<any>(input.cfg, '/public/v1/submit/create_authenticators', body);
  const result = out?.activity?.result?.createAuthenticatorsResult ?? out?.result?.createAuthenticatorsResult;
  const ids = Array.isArray(result?.authenticatorIds) ? result.authenticatorIds.map((v: unknown) => String(v)).filter(Boolean) : [];
  if (ids.length === 0) {
    throw new Error('Turnkey create_authenticators returned no authenticator ID.');
  }
  return { authenticatorId: ids[0], activityId: out?.activity?.id ? String(out.activity.id) : null };
}

export async function turnkeySignTransaction(input: {
  cfg: TurnkeyConfig;
  organizationId?: string;
  signWith: string;
  unsignedTransactionHex: `0x${string}`;
}): Promise<{ signedTransaction: `0x${string}`; activityId: string | null }> {
  assertTurnkeyNeverForBroadcastService();
  const orgId = input.organizationId ?? input.cfg.organizationId;
  const body = {
    type: 'ACTIVITY_TYPE_SIGN_TRANSACTION_V2',
    timestampMs: String(Date.now()),
    organizationId: orgId,
    parameters: {
      type: 'TRANSACTION_TYPE_ETHEREUM',
      signWith: input.signWith,
      unsignedTransaction: input.unsignedTransactionHex.replace(/^0x/i, ''),
    },
  };
  const out = await turnkeyPost<any>(input.cfg, '/public/v1/submit/sign_transaction', body);
  const activity = out?.activity;
  const raw = activity?.result?.signTransactionResult?.signedTransaction ?? out?.result?.signTransactionResult?.signedTransaction;
  if ((activity?.status && activity.status !== 'ACTIVITY_STATUS_COMPLETED') || typeof raw !== 'string' || !/^(?:0x)?[0-9a-fA-F]+$/.test(raw)) {
    throw new Error('Turnkey sign_transaction returned incomplete signature.');
  }
  const signedTransaction = (raw.startsWith('0x') ? raw : `0x${raw}`) as `0x${string}`;
  return { signedTransaction, activityId: activity?.id ? String(activity.id) : null };
}
