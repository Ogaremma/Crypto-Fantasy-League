'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import {
  env,
  isSupabaseConfigured,
  isTurnstileConfigured,
  getTurnstileSecretKey,
} from '@/lib/config';
import { getSupabaseServerClient } from '@backend/supabase/server';
import {
  displayNameSchema,
  emailOtpSchema,
  emailSchema,
  passwordSchema,
  sanitizeNextPath,
  usernameSchema,
  validateSignUpInput,
} from '@shared/auth/validation';
import { mapSupabaseAuthError, type SupabaseAuthErrorLike } from '@shared/auth/errors';
import { rateLimit } from '@backend/auth/rate-limit';
import { provisionInAppWalletForUser } from '@backend/wallet/service';
import type { AuthState } from '@shared/auth/action-state';

async function getOrigin(): Promise<string> {
  const headerList = await headers();
  const host = headerList.get('x-forwarded-host') ?? headerList.get('host');
  const proto = headerList.get('x-forwarded-proto') ?? 'https';
  if (host) return `${proto}://${host}`;
  return env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';
}

async function getClientIp(): Promise<string> {
  const headerList = await headers();
  return (
    headerList.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    headerList.get('x-real-ip') ||
    'unknown'
  );
}

function logAuthFailure(
  action: string,
  error: SupabaseAuthErrorLike & { name?: string | null }
): void {
  // Log only non-sensitive metadata so Vercel runtime logs surface root causes without exposing credentials or PII.
  console.error(`[auth:${action}] Supabase Auth request failed`, {
    code: error.code ?? null,
    status: error.status ?? null,
    name: error.name ?? null,
  });
}

function stringField(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value : '';
}

function withNextParam(path: string, next: string): string {
  if (next === '/dashboard') return path;
  const separator = path.includes('?') ? '&' : '?';
  return `${path}${separator}next=${encodeURIComponent(next)}`;
}

type TurnstileCheck =
  | { ok: true; captchaTokenForSupabase?: string }
  | { ok: false };

async function validateTurnstileToken(token: string | null): Promise<TurnstileCheck> {
  const secretKey = getTurnstileSecretKey();
  // The token is always forwarded to Supabase as well. When the app has its own
  // server secret we still verify locally first, but Supabase Bot and Abuse
  // Protection must also receive the token whenever its captcha check is enabled.
  if (!secretKey) {
    if (isTurnstileConfigured() && !token) {
      return { ok: false };
    }
    return { ok: true, captchaTokenForSupabase: token || undefined };
  }

  if (!token) {
    return { ok: false };
  }

  try {
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ secret: secretKey, response: token }),
    });

    const result = (await response.json()) as { success?: boolean };
    return result.success === true
      ? { ok: true, captchaTokenForSupabase: token }
      : { ok: false };
  } catch {
    return { ok: false };
  }
}

export async function signUpAction(
  _prevState: AuthState,
  formData: FormData
): Promise<AuthState> {
  if (!isSupabaseConfigured()) {
    return {
      status: 'error',
      message: 'Supabase is not configured. Add the credentials to .env.local first.',
    };
  }

  const limiter = rateLimit(`signup:${await getClientIp()}`, 5, 10 * 60_000);
  if (!limiter.allowed) {
    return {
      status: 'error',
      message: 'Too many signup attempts. Please try again later.',
      attempt: Date.now(),
      resetCaptcha: true,
    };
  }

  const next = sanitizeNextPath(stringField(formData, 'next') || null);
  const input = {
    email: stringField(formData, 'email'),
    password: stringField(formData, 'password'),
    confirmPassword: stringField(formData, 'confirmPassword'),
    username: stringField(formData, 'username'),
    displayName: stringField(formData, 'displayName'),
  };

  const validation = validateSignUpInput(input);
  if (!validation.success || !validation.data) {
    return {
      status: 'error',
      message: 'Please fix the highlighted fields.',
      fieldErrors: validation.fieldErrors,
    };
  }

  const normalized = validation.data;
  const captchaToken = stringField(formData, 'captchaToken').trim();
  const turnstile = await validateTurnstileToken(captchaToken);
  if (!turnstile.ok) {
    return {
      status: 'error',
      message: 'CAPTCHA verification failed. Please complete the challenge and try again.',
      fieldErrors: { captchaToken: 'Invalid or missing CAPTCHA token.' },
      attempt: Date.now(),
      resetCaptcha: true,
    };
  }

  const supabase = await getSupabaseServerClient();
  const { data, error } = await supabase.auth.signUp({
    email: normalized.email,
    password: normalized.password,
    options: {
      captchaToken: turnstile.captchaTokenForSupabase,
      data: {
        username: normalized.username,
        display_name: normalized.displayName,
      },
    },
  });

  if (error) {
    logAuthFailure('signup', error);
    const mapped = mapSupabaseAuthError(error, 'signup');
    return {
      status: 'error',
      message: mapped.message,
      fieldErrors: mapped.fieldErrors,
      attempt: Date.now(),
      resetCaptcha: true,
    };
  }

  // Always redirect to email verification unless the email is already confirmed.
  // Never reveal whether an email already exists. Supabase may return an
  // obfuscated user with no identities in that case.
  if (data.user && data.user.identities && data.user.identities.length === 0) {
    redirect(
      withNextParam(
        `/verify-email?email=${encodeURIComponent(normalized.email)}`,
        next
      )
    );
  }

  // Automatically provision the user's unique in-app Base Sepolia wallet on registration (idempotent, never blocks signup).
  if (data.user?.id) {
    await provisionInAppWalletForUser(data.user.id).catch(() => null);
  }

  if (data.user?.email_confirmed_at) {
    redirect(withNextParam('/onboarding', next));
  }

  redirect(
    withNextParam(`/verify-email?email=${encodeURIComponent(normalized.email)}`, next)
  );
}

export async function signInAction(
  _prevState: AuthState,
  formData: FormData
): Promise<AuthState> {
  if (!isSupabaseConfigured()) {
    return {
      status: 'error',
      message: 'Supabase is not configured. Add the credentials to .env.local first.',
    };
  }

  const limiter = rateLimit(`login:${await getClientIp()}`, 10, 5 * 60_000);
  if (!limiter.allowed) {
    return {
      status: 'error',
      message: 'Too many sign-in attempts. Please try again later.',
      attempt: Date.now(),
      resetCaptcha: true,
    };
  }

  const email = stringField(formData, 'email').trim().toLowerCase();
  const password = stringField(formData, 'password');
  const next = sanitizeNextPath(stringField(formData, 'next') || null);

  const parsedEmail = emailSchema.safeParse(email);
  if (!parsedEmail.success || !password) {
    return { status: 'error', message: 'Invalid email or password.' };
  }

  const captchaToken = stringField(formData, 'captchaToken').trim();
  const turnstile = await validateTurnstileToken(captchaToken);
  if (!turnstile.ok) {
    return {
      status: 'error',
      message: 'CAPTCHA verification failed. Please complete the challenge and try again.',
      fieldErrors: { captchaToken: 'Invalid or missing CAPTCHA token.' },
      attempt: Date.now(),
      resetCaptcha: true,
    };
  }

  const supabase = await getSupabaseServerClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email: parsedEmail.data,
    password,
    options: { captchaToken: turnstile.captchaTokenForSupabase },
  });

  if (error || !data.user) {
    if (error) logAuthFailure('login', error);
    const mapped = mapSupabaseAuthError(error ?? 'Invalid login', 'login');
    return {
      status: 'error',
      message: mapped.message,
      fieldErrors: mapped.fieldErrors,
      attempt: Date.now(),
      resetCaptcha: true,
    };
  }

  const { data: assurance } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();

  if (assurance?.nextLevel === 'aal2' && assurance.currentLevel !== 'aal2') {
    redirect(`/mfa-challenge?next=${encodeURIComponent(next)}`);
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('status, onboarding_completed, username')
    .eq('id', data.user.id)
    .maybeSingle();

  if (profile?.status && profile.status !== 'active') {
    await supabase.auth.signOut();
    return { status: 'error', message: 'This account is not available.' };
  }

  if (profile && (!profile.onboarding_completed || !profile.username)) {
    redirect(withNextParam('/onboarding', next));
  }

  redirect(next);
}

export async function verifyMfaAction(
  _prevState: AuthState,
  formData: FormData
): Promise<AuthState> {
  if (!isSupabaseConfigured()) {
    return { status: 'error', message: 'Supabase is not configured.' };
  }

  const limiter = rateLimit(`mfa:${await getClientIp()}`, 8, 5 * 60_000);
  if (!limiter.allowed) {
    return { status: 'error', message: 'Too many attempts. Please wait a moment and try again.' };
  }

  const code = stringField(formData, 'code').trim();
  const next = sanitizeNextPath(stringField(formData, 'next') || null);

  if (!/^\d{6}$/.test(code)) {
    return {
      status: 'error',
      message: 'Enter the 6-digit code from your authenticator app.',
      fieldErrors: { code: 'Enter a valid 6-digit code.' },
    };
  }

  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const { data: factorData, error: factorError } = await supabase.auth.mfa.listFactors();

  if (factorError) {
    return { status: 'error', message: 'Unable to load your security settings. Please try again.' };
  }

  const factor = factorData?.totp.find(
    (item: { id: string; status: string }) => item.status === 'verified'
  );

  if (!factor) {
    return {
      status: 'error',
      message: 'No verified authenticator is available. Sign in again or contact support.',
    };
  }

  const { data: challenge, error: challengeError } = await supabase.auth.mfa.challenge({
    factorId: factor.id,
  });

  if (challengeError || !challenge) {
    return { status: 'error', message: 'Unable to start verification. Please try again.' };
  }

  const { error: verifyError } = await supabase.auth.mfa.verify({
    factorId: factor.id,
    challengeId: challenge.id,
    code,
  });

  if (verifyError) {
    const message = verifyError.message.toLowerCase();

    if (message.includes('expired')) {
      return { status: 'error', message: 'That code expired. Reload the page and try again.' };
    }

    return {
      status: 'error',
      message: 'That code is not valid. Check your authenticator app and try again.',
      fieldErrors: { code: 'Invalid or expired code.' },
    };
  }

  redirect(next);
}

export async function requestPasswordResetAction(
  _prevState: AuthState,
  formData: FormData
): Promise<AuthState> {
  if (!isSupabaseConfigured()) {
    return { status: 'error', message: 'Supabase is not configured.' };
  }

  const limiter = rateLimit(`forgot:${await getClientIp()}`, 5, 10 * 60_000);
  if (!limiter.allowed) {
    return { status: 'error', message: 'Too many requests. Please try again later.' };
  }

  const email = stringField(formData, 'email').trim().toLowerCase();
  const parsedEmail = emailSchema.safeParse(email);

  if (!parsedEmail.success) {
    // Still avoid revealing account existence.
    return {
      status: 'success',
      message: 'If an account exists for that email, a reset link has been sent.',
    };
  }

  const captchaToken = stringField(formData, 'captchaToken').trim();
  const turnstile = await validateTurnstileToken(captchaToken);
  if (!turnstile.ok) {
    return {
      status: 'error',
      message: 'CAPTCHA verification failed. Please complete the challenge and try again.',
      fieldErrors: { captchaToken: 'Invalid or missing CAPTCHA token.' },
      attempt: Date.now(),
      resetCaptcha: true,
    };
  }

  const supabase = await getSupabaseServerClient();
  const { error } = await supabase.auth.resetPasswordForEmail(parsedEmail.data, {
    redirectTo: `${await getOrigin()}/auth/callback?next=/reset-password`,
    captchaToken: turnstile.captchaTokenForSupabase,
  });

  if (error) {
    logAuthFailure('reset-request', error);
    const mapped = mapSupabaseAuthError(error, 'reset');
    if (mapped.captchaFailed || mapped.emailDeliveryFailed) {
      return {
        status: 'error',
        message: mapped.message,
        fieldErrors: mapped.fieldErrors,
        attempt: Date.now(),
        resetCaptcha: true,
      };
    }
  }

  return {
    status: 'success',
    message: 'If an account exists for that email, a reset link has been sent.',
    attempt: Date.now(),
    resetCaptcha: true,
  };
}

export async function resetPasswordAction(
  _prevState: AuthState,
  formData: FormData
): Promise<AuthState> {
  if (!isSupabaseConfigured()) {
    return { status: 'error', message: 'Supabase is not configured.' };
  }

  const limiter = rateLimit(`reset:${await getClientIp()}`, 5, 10 * 60_000);
  if (!limiter.allowed) {
    return { status: 'error', message: 'Too many requests. Please try again later.' };
  }

  const password = stringField(formData, 'password');
  const confirmPassword = stringField(formData, 'confirmPassword');

  const parsed = passwordSchema.safeParse(password);
  if (!parsed.success) {
    return {
      status: 'error',
      message: parsed.error.issues[0]?.message ?? 'Password is not strong enough.',
      fieldErrors: { password: parsed.error.issues[0]?.message ?? 'Invalid password.' },
    };
  }

  if (password !== confirmPassword) {
    return {
      status: 'error',
      message: 'Passwords do not match.',
      fieldErrors: { confirmPassword: 'Passwords do not match.' },
    };
  }

  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return {
      status: 'error',
      message: 'Open the password reset link from your email before setting a new password.',
    };
  }

  const { error } = await supabase.auth.updateUser({ password });
  if (error) {
    logAuthFailure('reset-password', error);
    return { status: 'error', message: mapSupabaseAuthError(error, 'reset').message };
  }

  redirect('/login?message=password_updated');
}

export async function verifyEmailOtpAction(
  _prevState: AuthState,
  formData: FormData
): Promise<AuthState> {
  if (!isSupabaseConfigured()) {
    return { status: 'error', message: 'Supabase is not configured.' };
  }

  const ip = await getClientIp();
  const ipLimiter = rateLimit(`verify-otp-ip:${ip}`, 10, 10 * 60_000);
  if (!ipLimiter.allowed) {
    return {
      status: 'error',
      message: 'Too many verification attempts. Please wait a moment and try again.',
      attempt: Date.now(),
    };
  }

  const next = sanitizeNextPath(stringField(formData, 'next') || null);
  const emailRaw = stringField(formData, 'email').trim().toLowerCase();
  const tokenRaw = stringField(formData, 'token').replace(/\s+/g, '');

  const parsedEmail = emailSchema.safeParse(emailRaw);
  const parsedToken = emailOtpSchema.safeParse(tokenRaw);

  const fieldErrors: Record<string, string> = {};
  if (!parsedEmail.success) {
    fieldErrors.email = 'Enter the email address you used to sign up.';
  }
  if (!parsedToken.success) {
    fieldErrors.token =
      parsedToken.error.issues[0]?.message ?? 'Enter the 6-digit verification code.';
  }

  if (Object.keys(fieldErrors).length > 0 || !parsedEmail.success || !parsedToken.success) {
    return {
      status: 'error',
      message: 'Enter your email address and the 6-digit verification code.',
      fieldErrors,
      attempt: Date.now(),
    };
  }

  const emailLimiter = rateLimit(`verify-otp-email:${parsedEmail.data}`, 6, 10 * 60_000);
  if (!emailLimiter.allowed) {
    return {
      status: 'error',
      message: 'Too many verification attempts for this email. Please wait and request a new code.',
      attempt: Date.now(),
    };
  }

  const supabase = await getSupabaseServerClient();
  const { data, error } = await supabase.auth.verifyOtp({
    email: parsedEmail.data,
    token: parsedToken.data,
    type: 'email',
  });

  if (error) {
    logAuthFailure('verify-otp', error);
    const mapped = mapSupabaseAuthError(error, 'verify-otp');
    return {
      status: 'error',
      message: mapped.message,
      fieldErrors: mapped.fieldErrors,
      attempt: Date.now(),
    };
  }

  const user = data.user ?? (await supabase.auth.getUser()).data.user;
  if (!user || !user.email_confirmed_at) {
    return {
      status: 'error',
      message:
        'Verification completed, but your session could not be established. Please log in with your email and password.',
      attempt: Date.now(),
    };
  }

  await provisionInAppWalletForUser(user.id).catch(() => null);

  const { data: profile } = await supabase
    .from('profiles')
    .select('status, onboarding_completed, username')
    .eq('id', user.id)
    .maybeSingle();

  if (profile?.status && profile.status !== 'active') {
    await supabase.auth.signOut();
    return {
      status: 'error',
      message: 'This account is not available.',
      attempt: Date.now(),
    };
  }

  if (!profile || !profile.onboarding_completed || !profile.username) {
    redirect(withNextParam('/onboarding', next));
  }

  redirect(next);
}

export async function resendVerificationAction(
  _prevState: AuthState,
  formData: FormData
): Promise<AuthState> {
  if (!isSupabaseConfigured()) {
    return { status: 'error', message: 'Supabase is not configured.' };
  }

  const ip = await getClientIp();
  const ipLimiter = rateLimit(`resend:${ip}`, 3, 10 * 60_000);
  if (!ipLimiter.allowed) {
    return {
      status: 'error',
      message: 'Too many requests. Please wait before requesting another code.',
      resendCooldownSeconds: ipLimiter.retryAfterSeconds,
      attempt: Date.now(),
      resetCaptcha: true,
    };
  }

  const email = stringField(formData, 'email').trim().toLowerCase();
  const parsedEmail = emailSchema.safeParse(email);
  if (!parsedEmail.success) {
    return {
      status: 'error',
      message: 'Enter a valid email address to resend your code.',
      fieldErrors: { email: 'Enter a valid email address.' },
      attempt: Date.now(),
      resetCaptcha: true,
    };
  }

  const captchaToken = stringField(formData, 'captchaToken').trim();
  const turnstile = await validateTurnstileToken(captchaToken);
  if (!turnstile.ok) {
    return {
      status: 'error',
      message: 'CAPTCHA verification failed. Please complete the challenge and try again.',
      fieldErrors: { captchaToken: 'Invalid or missing CAPTCHA token.' },
      attempt: Date.now(),
      resetCaptcha: true,
    };
  }

  const emailCooldown = rateLimit(`resend-email:${parsedEmail.data}`, 1, 60_000);
  if (!emailCooldown.allowed) {
    return {
      status: 'error',
      message: `Please wait ${emailCooldown.retryAfterSeconds}s before requesting another code.`,
      resendCooldownSeconds: emailCooldown.retryAfterSeconds,
      attempt: Date.now(),
      resetCaptcha: true,
    };
  }

  const supabase = await getSupabaseServerClient();
  const { error } = await supabase.auth.resend({
    type: 'signup',
    email: parsedEmail.data,
    options: {
      captchaToken: turnstile.captchaTokenForSupabase,
    },
  });

  if (error) {
    logAuthFailure('resend-verification', error);
    const mapped = mapSupabaseAuthError(error, 'resend');
    if (mapped.captchaFailed || mapped.emailDeliveryFailed) {
      return {
        status: 'error',
        message: mapped.message,
        fieldErrors: mapped.fieldErrors,
        attempt: Date.now(),
        resetCaptcha: true,
      };
    }
    if (error.status === 429 || (error.code ?? '').toLowerCase().includes('rate_limit')) {
      return {
        status: 'error',
        message: mapped.message,
        resendCooldownSeconds: 60,
        attempt: Date.now(),
        resetCaptcha: true,
      };
    }
  }

  return {
    status: 'success',
    message: 'If that address can be verified, a new 6-digit verification code is on its way.',
    resendCooldownSeconds: 60,
    attempt: Date.now(),
    resetCaptcha: true,
  };
}

export async function completeOnboardingAction(
  _prevState: AuthState,
  formData: FormData
): Promise<AuthState> {
  if (!isSupabaseConfigured()) {
    return { status: 'error', message: 'Supabase is not configured.' };
  }

  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const next = sanitizeNextPath(stringField(formData, 'next') || null);
  const usernameRaw = stringField(formData, 'username').trim();
  const displayNameRaw = stringField(formData, 'displayName').trim();

  const parsedUsername = usernameSchema.safeParse(usernameRaw);
  const parsedDisplayName = displayNameSchema.safeParse(displayNameRaw);

  const fieldErrors: Record<string, string> = {};
  if (!parsedUsername.success) {
    fieldErrors.username = parsedUsername.error.issues[0]?.message ?? 'Invalid username.';
  }
  if (!parsedDisplayName.success) {
    fieldErrors.displayName =
      parsedDisplayName.error.issues[0]?.message ?? 'Invalid display name.';
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { status: 'error', message: 'Please fix the highlighted fields.', fieldErrors };
  }

  const username = parsedUsername.success ? parsedUsername.data : usernameRaw;
  const displayName = parsedDisplayName.success ? parsedDisplayName.data : displayNameRaw;

  const { data: currentProfile } = await supabase
    .from('profiles')
    .select('username')
    .eq('id', user.id)
    .maybeSingle();

  const unchanged =
    currentProfile?.username?.toLowerCase() === username.toLowerCase();

  if (!unchanged) {
    const { data: available, error: availabilityError } = await supabase.rpc(
      'is_username_available',
      { candidate: username }
    );

    if (availabilityError) {
      return {
        status: 'error',
        message: 'Unable to verify username availability right now. Please try again.',
      };
    }

    if (!available) {
      return {
        status: 'error',
        message: 'That username is not available.',
        fieldErrors: { username: 'That username is already taken.' },
      };
    }
  }

  const { error } = await supabase
    .from('profiles')
    .update({
      username,
      display_name: displayName,
      onboarding_completed: true,
    })
    .eq('id', user.id);

  if (error) {
    if (error.code === '23505') {
      return {
        status: 'error',
        message: 'That username was just taken. Please choose another.',
        fieldErrors: { username: 'That username is already taken.' },
      };
    }
    return { status: 'error', message: 'Unable to save your profile. Please try again.' };
  }

  await provisionInAppWalletForUser(user.id).catch(() => null);

  redirect(next);
}

export async function updateProfileAction(
  _prevState: AuthState,
  formData: FormData
): Promise<AuthState> {
  if (!isSupabaseConfigured()) {
    return { status: 'error', message: 'Supabase is not configured.' };
  }

  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) redirect('/login');

  const displayNameRaw = stringField(formData, 'displayName').trim();
  const parsedDisplayName = displayNameSchema.safeParse(displayNameRaw);

  if (!parsedDisplayName.success) {
    return {
      status: 'error',
      message: 'Please fix the highlighted fields.',
      fieldErrors: {
        displayName: parsedDisplayName.error.issues[0]?.message ?? 'Invalid display name.',
      },
    };
  }

  const { error } = await supabase
    .from('profiles')
    .update({ display_name: parsedDisplayName.data })
    .eq('id', user.id);

  if (error) {
    return { status: 'error', message: 'Unable to update your profile.' };
  }

  return { status: 'success', message: 'Profile updated.' };
}

export async function signOutAction(): Promise<void> {
  if (isSupabaseConfigured()) {
    try {
      const supabase = await getSupabaseServerClient();
      await supabase.auth.signOut();
    } catch {
      // Always redirect to login even if the network call fails.
    }
  }
  redirect('/login');
}

