import 'server-only';

import crypto from 'node:crypto';

const SELECTION_TOKEN_TTL_MS = 10 * 60 * 1000; // 10 minutes

interface SelectionTokenPayload {
  a: string; // actorId (bound to authenticated admin)
  t: string; // targetUserId (never exposed to browser)
  u: string | null; // username
  exp: number; // unix ms expiry
}

function getSigningSecret(): string {
  // Derive from server-only env vars without ever exposing or logging the secret.
  const base =
    process.env.ADMIN_SELECTION_TOKEN_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!base) {
    if (process.env.NODE_ENV === 'test' || process.env.NODE_ENV === 'development') {
      return crypto
        .createHash('sha256')
        .update('cfl-admin-selection-v1:local-dev-admin-selection-fallback')
        .digest('hex');
    }
    throw new Error(
      'Admin selection token signing secret is not configured (set ADMIN_SELECTION_TOKEN_SECRET or SUPABASE_SERVICE_ROLE_KEY).'
    );
  }
  return crypto.createHash('sha256').update(`cfl-admin-selection-v1:${base}`).digest('hex');
}

function signPayload(encodedPayload: string): string {
  return crypto
    .createHmac('sha256', getSigningSecret())
    .update(encodedPayload)
    .digest('base64url');
}

/**
 * Creates a short-lived, HMAC-signed opaque token representing a selected user account.
 * Bound to the requesting administrator's ID so tokens cannot be forged or replayed across admins.
 * Prevents exposing raw account UUIDs in browser-facing JSON responses.
 */
export function createAdminSelectionToken(input: {
  actorId: string;
  targetUserId: string;
  username: string | null;
  nowMs?: number;
}): string {
  const payload: SelectionTokenPayload = {
    a: input.actorId,
    t: input.targetUserId,
    u: input.username,
    exp: (input.nowMs ?? Date.now()) + SELECTION_TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signPayload(encoded);
  return `${encoded}.${sig}`;
}

export function verifyAdminSelectionToken(
  token: string,
  expectedActorId: string,
  nowMs: number = Date.now()
): { valid: true; targetUserId: string; username: string | null } | { valid: false; reason: string } {
  const trimmed = (token ?? '').trim();
  const dotIdx = trimmed.indexOf('.');
  if (dotIdx <= 0 || dotIdx === trimmed.length - 1) {
    return { valid: false, reason: 'Invalid user selection token. Please search and select the user again.' };
  }

  const encoded = trimmed.slice(0, dotIdx);
  const sig = trimmed.slice(dotIdx + 1);
  const expectedSig = signPayload(encoded);

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return { valid: false, reason: 'User selection token signature is invalid. Please search and select the user again.' };
  }

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as SelectionTokenPayload;
    if (!parsed || typeof parsed.a !== 'string' || typeof parsed.t !== 'string' || typeof parsed.exp !== 'number') {
      return { valid: false, reason: 'Malformed user selection token.' };
    }
    if (parsed.a !== expectedActorId) {
      return { valid: false, reason: 'User selection token does not belong to the current administrator session.' };
    }
    if (nowMs > parsed.exp) {
      return { valid: false, reason: 'User selection expired. Please search and select the user again.' };
    }
    return { valid: true, targetUserId: parsed.t, username: parsed.u ?? null };
  } catch {
    return { valid: false, reason: 'Unable to decode user selection token.' };
  }
}
