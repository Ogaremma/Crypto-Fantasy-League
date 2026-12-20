import 'server-only';

import crypto from 'node:crypto';
import { getSupabaseServiceClient } from '@backend/supabase/server';
import { BASE_SEPOLIA_CHAIN_ID } from '@backend/wallet/provider';
import {
  getTurnkeyConfig,
  turnkeyCreateAuthenticators,
  turnkeyListUsers,
  type TurnkeyAuthenticatorTransport,
} from '@backend/wallet/turnkey';
import { redactSensitive } from '@backend/signing/policy';
import { isSupabaseConfigured } from '@/lib/config';

const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const BASE64URL_RE = /^[A-Za-z0-9_-]{1,2048}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const TRANSPORT_MAP: Record<string, TurnkeyAuthenticatorTransport> = {
  ble: 'AUTHENTICATOR_TRANSPORT_BLE',
  internal: 'AUTHENTICATOR_TRANSPORT_INTERNAL',
  nfc: 'AUTHENTICATOR_TRANSPORT_NFC',
  usb: 'AUTHENTICATOR_TRANSPORT_USB',
  hybrid: 'AUTHENTICATOR_TRANSPORT_HYBRID',
  AUTHENTICATOR_TRANSPORT_BLE: 'AUTHENTICATOR_TRANSPORT_BLE',
  AUTHENTICATOR_TRANSPORT_INTERNAL: 'AUTHENTICATOR_TRANSPORT_INTERNAL',
  AUTHENTICATOR_TRANSPORT_NFC: 'AUTHENTICATOR_TRANSPORT_NFC',
  AUTHENTICATOR_TRANSPORT_USB: 'AUTHENTICATOR_TRANSPORT_USB',
  AUTHENTICATOR_TRANSPORT_HYBRID: 'AUTHENTICATOR_TRANSPORT_HYBRID',
};

export interface PublicWalletPasskey {
  id: string;
  credentialId: string;
  rpId: string;
  authenticatorName: string;
  transports: string[];
  createdAt: string;
}

function stripQuotes(value: string | undefined): string {
  const trimmed = (value ?? '').trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function isTurnkeyPasskeyEnrollmentEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return stripQuotes(env.TURNKEY_PASSKEY_ENABLED) === 'true' && stripQuotes(env.TURNKEY_PROVISIONING_ENABLED) === 'true';
}

export function resolveExpectedRpId(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.TURNKEY_EXPECTED_RP_ID?.trim().replace(/^["']|["']$/g, '').toLowerCase();
  if (explicit && /^[a-z0-9.-]{1,253}$/.test(explicit)) return explicit;
  const appUrl = env.NEXT_PUBLIC_APP_URL?.trim().replace(/^["']|["']$/g, '');
  if (appUrl) {
    try {
      return new URL(appUrl).hostname.toLowerCase();
    } catch {
      // fall through
    }
  }
  throw new Error('TURNKEY_EXPECTED_RP_ID (or NEXT_PUBLIC_APP_URL) is required for passkey enrollment.');
}

export function validateRegistrationClientData(input: {
  clientDataJsonBase64Url: string;
  expectedChallenge: string;
  expectedRpId: string;
}): { ok: true; origin: string } | { ok: false; error: string } {
  try {
    const raw = Buffer.from(input.clientDataJsonBase64Url, 'base64url').toString('utf8');
    const parsed = JSON.parse(raw) as { type?: unknown; challenge?: unknown; origin?: unknown };
    if (parsed.type !== 'webauthn.create') {
      return { ok: false, error: 'WebAuthn clientDataJSON type must be webauthn.create.' };
    }
    if (parsed.challenge !== input.expectedChallenge) {
      return { ok: false, error: 'WebAuthn challenge mismatch.' };
    }
    if (typeof parsed.origin !== 'string') {
      return { ok: false, error: 'WebAuthn origin is missing.' };
    }
    const url = new URL(parsed.origin);
    const host = url.hostname.toLowerCase();
    const isLocalhost = host === 'localhost' || host === '127.0.0.1';
    if (url.protocol !== 'https:' && !isLocalhost) {
      return { ok: false, error: 'WebAuthn origin must use HTTPS.' };
    }
    const rp = input.expectedRpId.toLowerCase();
    const rpMatches = host === rp || host.endsWith(`.${rp}`);
    if (!rpMatches) {
      return { ok: false, error: 'WebAuthn origin does not match configured RP ID.' };
    }
    return { ok: true, origin: parsed.origin };
  } catch {
    return { ok: false, error: 'Malformed WebAuthn clientDataJSON.' };
  }
}

export function normalizeTransports(raw: unknown): TurnkeyAuthenticatorTransport[] {
  if (!Array.isArray(raw)) return ['AUTHENTICATOR_TRANSPORT_INTERNAL'];
  const mapped = raw
    .map((v) => (typeof v === 'string' ? TRANSPORT_MAP[v.trim()] : undefined))
    .filter((v): v is TurnkeyAuthenticatorTransport => Boolean(v));
  return mapped.length > 0 ? [...new Set(mapped)] : ['AUTHENTICATOR_TRANSPORT_INTERNAL'];
}

export async function listActivePasskeysForUser(userId: string): Promise<PublicWalletPasskey[]> {
  if (!isSupabaseConfigured()) return [];
  const service = getSupabaseServiceClient();
  const { data, error } = await (service.from('wallet_passkeys' as any) as any)
    .select('id, credential_id, rp_id, authenticator_name, transports, created_at')
    .eq('user_id', userId)
    .eq('status', 'active')
    .order('created_at', { ascending: false });
  if (error || !Array.isArray(data)) return [];
  return data.map((row: any) => ({
    id: String(row.id),
    credentialId: String(row.credential_id),
    rpId: String(row.rp_id),
    authenticatorName: String(row.authenticator_name),
    transports: Array.isArray(row.transports) ? row.transports.map(String) : [],
    createdAt: String(row.created_at),
  }));
}

export async function issuePasskeyRegistrationChallenge(input: {
  userId: string;
  email: string;
  displayName?: string | null;
}): Promise<
  | {
      ok: true;
      challengeId: string;
      challenge: string;
      expiresAt: string;
      rp: { id: string; name: string };
      user: { id: string; name: string; displayName: string };
      excludeCredentials: Array<{ id: string; type: 'public-key' }>;
    }
  | { ok: false; status: number; error: string }
> {
  if (!isSupabaseConfigured()) return { ok: false, status: 503, error: 'Supabase is not configured.' };
  if (!isTurnkeyPasskeyEnrollmentEnabled()) {
    return { ok: false, status: 503, error: 'Turnkey passkey enrollment is disabled.' };
  }
  const cfg = getTurnkeyConfig();
  if (!cfg) return { ok: false, status: 503, error: 'Turnkey credentials are not configured.' };

  let rpId: string;
  try {
    rpId = resolveExpectedRpId();
  } catch (err) {
    return { ok: false, status: 503, error: err instanceof Error ? err.message : 'RP ID unavailable.' };
  }

  const service = getSupabaseServiceClient();
  const { data: wallet, error: walletErr } = await (service.from('wallet_accounts') as any)
    .select('id, provider, status, chain_id, provider_sub_org_id, provider_user_id')
    .eq('user_id', input.userId)
    .maybeSingle();

  const subOrgId = wallet?.provider_sub_org_id || wallet?.provider_user_id;
  if (walletErr || !wallet || wallet.provider !== 'turnkey' || wallet.status !== 'ready' || wallet.chain_id !== BASE_SEPOLIA_CHAIN_ID || !subOrgId) {
    return { ok: false, status: 409, error: 'Provision a ready Turnkey Base Sepolia wallet before enrolling a passkey.' };
  }

  const challenge = crypto.randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS).toISOString();
  const { data: row, error: insErr } = await (service.from('wallet_passkey_challenges' as any) as any)
    .insert({
      user_id: input.userId,
      challenge,
      rp_id: rpId,
      expires_at: expiresAt,
    })
    .select('id')
    .single();

  if (insErr || !row?.id) {
    return { ok: false, status: 503, error: 'Unable to issue passkey challenge. Ensure passkey migration is applied.' };
  }

  const existing = await listActivePasskeysForUser(input.userId);
  return {
    ok: true,
    challengeId: String(row.id),
    challenge,
    expiresAt,
    rp: { id: rpId, name: 'Crypto Fantasy League' },
    user: {
      id: Buffer.from(input.userId.replace(/-/g, ''), 'hex').toString('base64url'),
      name: input.email,
      displayName: (input.displayName || input.email).slice(0, 64),
    },
    excludeCredentials: existing.map((k) => ({ id: k.credentialId, type: 'public-key' as const })),
  };
}

export async function registerTurnkeyPasskey(input: {
  userId: string;
  challengeId: string;
  authenticatorName?: string;
  credentialId: string;
  clientDataJson: string;
  attestationObject: string;
  transports?: unknown;
}): Promise<{ ok: true; passkey: PublicWalletPasskey } | { ok: false; status: number; error: string }> {
  if (!isSupabaseConfigured()) return { ok: false, status: 503, error: 'Supabase is not configured.' };
  if (!isTurnkeyPasskeyEnrollmentEnabled()) {
    return { ok: false, status: 503, error: 'Turnkey passkey enrollment is disabled.' };
  }
  const cfg = getTurnkeyConfig();
  if (!cfg) return { ok: false, status: 503, error: 'Turnkey credentials are not configured.' };

  if (!UUID_RE.test(input.challengeId) || !BASE64URL_RE.test(input.credentialId) || !input.clientDataJson || !input.attestationObject) {
    return { ok: false, status: 400, error: 'Invalid passkey attestation payload.' };
  }
  const authenticatorName = (input.authenticatorName || 'CFL Passkey').trim().slice(0, 120) || 'CFL Passkey';

  const service = getSupabaseServiceClient();
  const { data: challengeRow, error: chErr } = await (service.from('wallet_passkey_challenges' as any) as any)
    .update({ consumed_at: new Date().toISOString() })
    .eq('id', input.challengeId)
    .eq('user_id', input.userId)
    .is('consumed_at', null)
    .gt('expires_at', new Date().toISOString())
    .select('id, challenge, rp_id')
    .maybeSingle();

  if (chErr || !challengeRow) {
    return { ok: false, status: 400, error: 'Passkey challenge is missing, expired, or already used.' };
  }

  const clientDataCheck = validateRegistrationClientData({
    clientDataJsonBase64Url: input.clientDataJson,
    expectedChallenge: String(challengeRow.challenge),
    expectedRpId: String(challengeRow.rp_id),
  });
  if (!clientDataCheck.ok) {
    return { ok: false, status: 400, error: clientDataCheck.error };
  }

  const { data: wallet, error: walletErr } = await (service.from('wallet_accounts') as any)
    .select('id, provider, status, chain_id, provider_sub_org_id, provider_user_id, provider_root_user_id')
    .eq('user_id', input.userId)
    .maybeSingle();

  const subOrgId = wallet?.provider_sub_org_id || wallet?.provider_user_id;
  if (walletErr || !wallet || wallet.provider !== 'turnkey' || wallet.status !== 'ready' || wallet.chain_id !== BASE_SEPOLIA_CHAIN_ID || !subOrgId) {
    return { ok: false, status: 409, error: 'Ready Turnkey Base Sepolia wallet not found.' };
  }

  let turnkeyUserId = String(wallet.provider_root_user_id || '');
  if (!turnkeyUserId) {
    try {
      const users = await turnkeyListUsers({ cfg, organizationId: String(subOrgId) });
      if (users.length === 0) {
        return { ok: false, status: 502, error: 'Unable to resolve Turnkey sub-organization root user.' };
      }
      turnkeyUserId = users[0].userId;
    } catch {
      return { ok: false, status: 502, error: 'Unable to resolve Turnkey sub-organization root user.' };
    }
  }

  const transports = normalizeTransports(input.transports);
  let created;
  try {
    created = await turnkeyCreateAuthenticators({
      cfg,
      organizationId: String(subOrgId),
      turnkeyUserId,
      authenticatorName,
      challenge: String(challengeRow.challenge),
      attestation: {
        credentialId: input.credentialId,
        clientDataJson: input.clientDataJson,
        attestationObject: input.attestationObject,
        transports,
      },
    });
  } catch (err) {
    const raw = (err instanceof Error ? err.message : 'Turnkey authenticator registration failed.')
      .replace(/-----BEGIN [A-Z0-9 ]+-----[\s\S]*?-----END [A-Z0-9 ]+-----/g, '[REDACTED_PEM]')
      .replace(/\b[a-fA-F0-9]{64,}\b/g, '[REDACTED_HEX]');
    const safe = (redactSensitive(raw) ?? 'Turnkey authenticator registration failed.')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200);
    return {
      ok: false,
      status: 502,
      error: safe || 'Turnkey authenticator registration failed.',
    };
  }

  const { data: inserted, error: insErr } = await (service.from('wallet_passkeys' as any) as any)
    .insert({
      user_id: input.userId,
      wallet_account_id: wallet.id,
      provider_sub_org_id: String(subOrgId),
      turnkey_user_id: turnkeyUserId,
      turnkey_authenticator_id: created.authenticatorId,
      credential_id: input.credentialId,
      rp_id: String(challengeRow.rp_id),
      authenticator_name: authenticatorName,
      transports,
      status: 'active',
    })
    .select('id, credential_id, rp_id, authenticator_name, transports, created_at')
    .single();

  if (insErr || !inserted) {
    return { ok: false, status: 500, error: 'Passkey was registered in Turnkey but local persistence failed.' };
  }

  return {
    ok: true,
    passkey: {
      id: String(inserted.id),
      credentialId: String(inserted.credential_id),
      rpId: String(inserted.rp_id),
      authenticatorName: String(inserted.authenticator_name),
      transports: Array.isArray(inserted.transports) ? inserted.transports.map(String) : [],
      createdAt: String(inserted.created_at),
    },
  };
}
