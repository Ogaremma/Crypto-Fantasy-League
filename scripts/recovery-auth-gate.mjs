/**
 * Full LOCAL Auth gate: captcha, email OTP confirmation, refresh invalidation,
 * password reset via emailed code, and TOTP MFA enrollment + challenge.
 *
 * Never prints credentials, OTPs, tokens, or email addresses.
 * Strictly local: refuses any non-local Supabase URL.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { totp } from './recovery-local-totp.mjs';
import { spawnSync } from 'node:child_process';
import { createClient } from '@supabase/supabase-js';

const CAPTCHA_TEST_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX'; // Cloudflare always-pass test token (local test secret)

const status = spawnSync('cmd.exe', ['/d', '/s', '/c', 'npx supabase status -o json'], {
  encoding: 'utf8',
  timeout: 120_000,
});
assert.equal(status.status, 0, 'Local Supabase unavailable');
const raw = String(status.stdout || '');
const local = JSON.parse(raw.slice(raw.indexOf('{')));
const apiUrl = local.API_URL;
assert(
  ['127.0.0.1', 'localhost'].includes(new URL(apiUrl).hostname),
  'Refusing to run the auth gate against a hosted Supabase URL'
);
const mailpit = String(local.MAILPIT_URL || 'http://127.0.0.1:54324').replace(/\/$/, '');

const clientOptions = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(apiUrl, local.SERVICE_ROLE_KEY, clientOptions);

const results = [];
function gate(name, passed, detail = {}) {
  results.push({ name, passed });
  console.log(JSON.stringify({ gate: name, passed, ...detail }));
}

function newClient() {
  return createClient(apiUrl, local.ANON_KEY, clientOptions);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function mailpitJson(path) {
  const res = await fetch(`${mailpit}${path}`);
  if (!res.ok) throw new Error(`Mailpit ${res.status} for ${path}`);
  return res.json();
}

async function snapshotMessageIds() {
  const data = await mailpitJson('/api/v1/messages?limit=200');
  return new Set((data.messages || []).map((m) => m.ID));
}

async function waitForEmail(toAddress, subjectIncludes, seenIds, timeoutMs = 20_000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const data = await mailpitJson('/api/v1/messages?limit=200');
    for (const msg of data.messages || []) {
      if (seenIds.has(msg.ID)) continue;
      const toList = (msg.To || []).map((t) => String(t.Address || '').toLowerCase());
      if (!toList.includes(toAddress.toLowerCase())) continue;
      if (subjectIncludes && !String(msg.Subject || '').toLowerCase().includes(subjectIncludes.toLowerCase())) continue;
      seenIds.add(msg.ID);
      return await mailpitJson(`/api/v1/message/${msg.ID}`);
    }
    await sleep(400);
  }
  return null;
}

function extractOtp(message) {
  const body = String(message?.Text || '') + '\n' + String(message?.HTML || '').replace(/<[^>]+>/g, ' ');
  const match = /\b(\d{6})\b/.exec(body);
  return match ? match[1] : null;
}

const email = `release-auth-${randomUUID()}@example.test`;
const newEmailPassword = `${randomUUID()}Aa1!`;
const originalPassword = `${randomUUID()}Bb2!`;
let userId = null;

try {
  const client = newClient();
  const anonymous = newClient();

  const noCaptcha = await client.auth.signUp({ email, password: originalPassword });
  gate('captcha enforced on signup without token', noCaptcha.error?.code === 'captcha_failed', {
    errorCode: noCaptcha.error?.code ?? null,
  });

  const seen = await snapshotMessageIds();
  const signupStart = Date.now();
  const signup = await client.auth.signUp({
    email,
    password: originalPassword,
    options: { captchaToken: CAPTCHA_TEST_TOKEN },
  });
  userId = signup.data.user?.id ?? null;
  gate(
    'signup accepted with valid captcha token and DEFERS session until email OTP',
    !signup.error && !!userId && !signup.data.session && !signup.data.user?.email_confirmed_at,
    { sessionCreated: !!signup.data.session, emailConfirmedWithoutOtp: !!signup.data.user?.email_confirmed_at }
  );

  const confirmationEmail = await waitForEmail(email, 'verification', seen);
  const signupOtp = extractOtp(confirmationEmail);
  gate('confirmation email delivered with 6-digit OTP', !!confirmationEmail && !!signupOtp && signupOtp.length === 6, {
    delivered: !!confirmationEmail,
    digits: signupOtp?.length ?? 0,
  });

  const verify = signupOtp
    ? await client.auth.verifyOtp({ email, token: signupOtp, type: 'signup' })
    : { data: { session: null }, error: { code: 'no_otp' } };
  gate('six-digit OTP confirms email and creates a session', !verify.error && !!verify.data.session, {
    errorCode: verify.error?.code ?? null,
  });

  const { data: aalBefore } = await client.auth.mfa.getAuthenticatorAssuranceLevel();
  gate('post-OTP session is aal1 (no MFA factor enrolled yet)', aalBefore?.currentLevel === 'aal1' && (!aalBefore?.nextLevel || aalBefore.nextLevel === 'aal1'), {
    currentLevel: aalBefore?.currentLevel ?? null,
    nextLevel: aalBefore?.nextLevel ?? null,
  });

  const refreshToken = verify.data.session?.refresh_token;
  const logout = await client.auth.signOut({ scope: 'global' });
  const replay = refreshToken ? await client.auth.refreshSession({ refresh_token: refreshToken }) : null;
  gate('logout invalidates refresh-token replay', !logout.error && !!replay?.error, {
    replayRejected: !!replay?.error,
  });

  const login = await anonymous.auth.signInWithPassword({ email, password: originalPassword, options: { captchaToken: CAPTCHA_TEST_TOKEN } });
  gate('password sign-in works after OTP confirmation', !login.error && !!login.data.session, {
    errorCode: login.error?.code ?? null,
  });

  const waitMs = Math.max(0, 61_000 - (Date.now() - signupStart));
  if (waitMs > 0) await sleep(waitMs);

  const seen2 = await snapshotMessageIds();
  const resetClient = newClient();
  const resetRequest = await resetClient.auth.resetPasswordForEmail(email, {
    redirectTo: 'http://localhost:3000/reset-password',
    captchaToken: CAPTCHA_TEST_TOKEN,
  });
  const recoveryEmail = resetRequest.error ? null : await waitForEmail(email, 'reset', seen2);
  const resetOtp = extractOtp(recoveryEmail);
  gate('password reset email delivered with 6-digit code', !resetRequest.error && !!recoveryEmail && !!resetOtp, {
    requestErrorCode: resetRequest.error?.code ?? null,
    delivered: !!recoveryEmail,
  });

  const recoveryVerify = resetOtp
    ? await resetClient.auth.verifyOtp({ email, token: resetOtp, type: 'recovery' })
    : { data: { session: null }, error: { code: 'no_otp' } };
  const updated = recoveryVerify.data.session
    ? await resetClient.auth.updateUser({ password: newEmailPassword })
    : { error: { code: 'no_session' } };
  gate('reset code grants session and password can be changed', !recoveryVerify.error && !!recoveryVerify.data.session && !updated.error, {
    verifyErrorCode: recoveryVerify.error?.code ?? null,
  });

  const oldLogin = await newClient().auth.signInWithPassword({ email, password: originalPassword, options: { captchaToken: CAPTCHA_TEST_TOKEN } });
  const newLogin = await newClient().auth.signInWithPassword({ email, password: newEmailPassword, options: { captchaToken: CAPTCHA_TEST_TOKEN } });
  gate('old password rejected, new password accepted', !!oldLogin.error && !newLogin.error && !!newLogin.data.session, {
    oldRejected: !!oldLogin.error,
  });

  const mfaClient = newClient();
  const mfaLogin = await mfaClient.auth.signInWithPassword({ email, password: newEmailPassword, options: { captchaToken: CAPTCHA_TEST_TOKEN } });
  const enrollment = mfaLogin.data.session
    ? await mfaClient.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'Release gate TOTP' })
    : { error: { code: 'no_session' } };
  const factorId = enrollment.data?.id;
  const secret = enrollment.data?.totp?.secret;
  gate('TOTP enrollment returns a factor and secret', !enrollment.error && !!factorId && !!secret, {
    errorCode: enrollment.error?.code ?? null,
  });

  let mfaVerified = false;
  if (factorId && secret) {
    const code = totp(secret);
    const challenge = await mfaClient.auth.mfa.challenge({ factorId });
    const challengeId = challenge.data?.id;
    if (challengeId) {
      const verified = await mfaClient.auth.mfa.verify({ factorId, challengeId, code });
      mfaVerified = !verified.error;
    }
  }
  const { data: aalAfter } = await mfaClient.auth.mfa.getAuthenticatorAssuranceLevel();
  gate('TOTP challenge upgrades session to aal2', mfaVerified && aalAfter?.currentLevel === 'aal2', {
    currentLevel: aalAfter?.currentLevel ?? null,
  });

  const secondSession = await newClient().auth.signInWithPassword({ email, password: newEmailPassword, options: { captchaToken: CAPTCHA_TEST_TOKEN } });
  const { data: aalSecond } = secondSession.data.session
    ? await (async () => {
        const c = newClient();
        await c.auth.signInWithPassword({ email, password: newEmailPassword, options: { captchaToken: CAPTCHA_TEST_TOKEN } });
        return c.auth.mfa.getAuthenticatorAssuranceLevel();
      })()
    : { data: null };
  gate('new password login requires MFA step (aal1 -> aal2)', aalSecond?.currentLevel === 'aal1' && aalSecond?.nextLevel === 'aal2', {
    currentLevel: aalSecond?.currentLevel ?? null,
  });
} catch (err) {
  gate('auth gate execution', false, { error: err instanceof Error ? err.message : String(err) });
} finally {
  if (userId) {
    await admin.from('usdc_accounts').delete().eq('owner_user_id', userId).eq('balance_base_units', 0);
    const removed = await admin.auth.admin.deleteUser(userId);
    gate('fixture user deleted', !removed.error, { errorCode: removed.error?.code ?? null });
  }
  const failed = results.filter((r) => !r.passed);
  console.log(
    JSON.stringify({
      localOnly: true,
      authGate: failed.length === 0 ? 'ALL_PASS' : 'FAILED',
      passed: results.length - failed.length,
      failed: failed.length,
    })
  );
  if (failed.length > 0) process.exitCode = 1;
}
