'use client';

import { useEffect, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import { useFormState } from 'react-dom';
import Link from 'next/link';
import { resendVerificationAction, verifyEmailOtpAction } from '@/app/(auth)/actions';
import type { AuthState } from '@shared/auth/action-state';
import {
  EMAIL_OTP_LENGTH,
  emailSchema,
  maskEmailAddress,
  sanitizeNextPath,
} from '@shared/auth/validation';
import { cn } from '@/lib/utils';
import { AuthField } from './auth-field';
import { SubmitButton } from './submit-button';
import { TurnstileCaptcha, useTurnstile } from './turnstile';

const initialState: AuthState = { status: 'idle' };
const DEFAULT_RESEND_COOLDOWN_SECONDS = 60;

export function VerifyEmailForm({
  email: initialEmail,
  nextPath,
}: {
  email?: string;
  nextPath?: string;
}) {
  const safeNextPath = sanitizeNextPath(nextPath);
  const normalizedInitialEmail = initialEmail?.trim().toLowerCase() ?? '';
  const hasValidInitialEmail = emailSchema.safeParse(normalizedInitialEmail).success;

  const [email, setEmail] = useState(normalizedInitialEmail);
  const [editingEmail, setEditingEmail] = useState(!hasValidInitialEmail);
  const [digits, setDigits] = useState<string[]>(() => Array(EMAIL_OTP_LENGTH).fill(''));
  const [cooldown, setCooldown] = useState(hasValidInitialEmail ? DEFAULT_RESEND_COOLDOWN_SECONDS : 0);

  const inputRefs = useRef<Array<HTMLInputElement | null>>([]);

  const [verifyState, verifyAction] = useFormState(verifyEmailOtpAction, initialState);
  const [resendState, resendAction] = useFormState(resendVerificationAction, initialState);

  const {
    token: captchaToken,
    error: captchaError,
    isConfigured: captchaConfigured,
    isVerified: captchaVerified,
    widgetRef: captchaWidgetRef,
    handleVerify,
    handleExpired,
    handleError,
    reset: resetCaptcha,
  } = useTurnstile();

  // Countdown timer for resending verification codes.
  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((current) => (current <= 1 ? 0 : current - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  // Reset Turnstile and apply server cooldown after every resend response.
  useEffect(() => {
    if (!resendState.attempt) return;
    if (resendState.resetCaptcha) {
      resetCaptcha();
    }
    if (resendState.resendCooldownSeconds && resendState.resendCooldownSeconds > 0) {
      setCooldown(resendState.resendCooldownSeconds);
    }
  }, [resendState.attempt, resendState.resetCaptcha, resendState.resendCooldownSeconds, resetCaptcha]);

  // Clear OTP boxes and focus first input when a submitted code is rejected.
  useEffect(() => {
    if (verifyState.status === 'error' && verifyState.attempt && verifyState.fieldErrors?.token) {
      setDigits(Array(EMAIL_OTP_LENGTH).fill(''));
      inputRefs.current[0]?.focus();
    }
  }, [verifyState.status, verifyState.attempt, verifyState.fieldErrors?.token]);

  const otpCode = digits.join('');
  const maskedEmail = maskEmailAddress(email);
  const isVerifyDisabled = otpCode.length !== EMAIL_OTP_LENGTH || !email.trim();
  const isResendDisabled =
    cooldown > 0 || !email.trim() || (captchaConfigured && !captchaVerified);

  function focusIndex(index: number) {
    const clamped = Math.max(0, Math.min(EMAIL_OTP_LENGTH - 1, index));
    inputRefs.current[clamped]?.focus();
    inputRefs.current[clamped]?.select();
  }

  function applyPastedDigits(rawText: string, startIndex: number) {
    const extracted = rawText.replace(/\D/g, '').slice(0, EMAIL_OTP_LENGTH);
    if (!extracted) return;

    setDigits((prev) => {
      const next = [...prev];
      const base = extracted.length >= EMAIL_OTP_LENGTH ? 0 : startIndex;
      for (let i = 0; i < extracted.length && base + i < EMAIL_OTP_LENGTH; i += 1) {
        next[base + i] = extracted[i];
      }
      return next;
    });

    const targetIndex =
      extracted.length >= EMAIL_OTP_LENGTH
        ? EMAIL_OTP_LENGTH - 1
        : Math.min(EMAIL_OTP_LENGTH - 1, startIndex + extracted.length);
    focusIndex(targetIndex);
  }

  function handleDigitChange(index: number, rawValue: string) {
    const cleaned = rawValue.replace(/\D/g, '');
    if (!cleaned) {
      setDigits((prev) => {
        const next = [...prev];
        next[index] = '';
        return next;
      });
      return;
    }

    if (cleaned.length > 1) {
      applyPastedDigits(cleaned, index);
      return;
    }

    setDigits((prev) => {
      const next = [...prev];
      next[index] = cleaned;
      return next;
    });

    if (index < EMAIL_OTP_LENGTH - 1) {
      focusIndex(index + 1);
    }
  }

  function handleDigitKeyDown(index: number, event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Backspace') {
      if (digits[index]) {
        event.preventDefault();
        setDigits((prev) => {
          const next = [...prev];
          next[index] = '';
          return next;
        });
      } else if (index > 0) {
        event.preventDefault();
        setDigits((prev) => {
          const next = [...prev];
          next[index - 1] = '';
          return next;
        });
        focusIndex(index - 1);
      }
      return;
    }

    if (event.key === 'ArrowLeft' && index > 0) {
      event.preventDefault();
      focusIndex(index - 1);
      return;
    }

    if (event.key === 'ArrowRight' && index < EMAIL_OTP_LENGTH - 1) {
      event.preventDefault();
      focusIndex(index + 1);
    }
  }

  function handleDigitPaste(index: number, event: ClipboardEvent<HTMLInputElement>) {
    const pasted = event.clipboardData.getData('text');
    if (!pasted) return;
    event.preventDefault();
    applyPastedDigits(pasted, index);
  }

  return (
    <div className="space-y-6">
      {!editingEmail && maskedEmail ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] px-4 py-3 text-sm">
          <div className="min-w-0">
            <p className="text-xs text-[var(--color-text-muted)]">Code sent to</p>
            <p className="mt-0.5 truncate font-mono text-sm font-medium text-[var(--color-text-primary)]">
              {maskedEmail}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setEditingEmail(true)}
            className="shrink-0 text-xs font-medium text-[var(--color-text-tertiary)] underline-offset-4 hover:text-[var(--color-text-primary)] hover:underline"
          >
            Change email
          </button>
        </div>
      ) : null}

      <form action={verifyAction} className="space-y-5" noValidate>
        <input type="hidden" name="next" value={safeNextPath} />
        {verifyState.message ? (
          <div
            role="alert"
            className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm leading-relaxed text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300"
          >
            {verifyState.message}
          </div>
        ) : null}

        {editingEmail || !maskedEmail ? (
          <AuthField
            label="Email address"
            name="email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={setEmail}
            placeholder="you@example.com"
            error={verifyState.fieldErrors?.email}
          />
        ) : (
          <input type="hidden" name="email" value={email} />
        )}

        <fieldset className="space-y-2.5">
          <legend className="label mb-0">6-digit verification code</legend>
          <div
            className="grid grid-cols-6 gap-2 sm:gap-3"
            role="group"
            aria-label="Six-digit email verification code"
          >
            {digits.map((digit, index) => (
              <input
                key={index}
                ref={(el) => {
                  inputRefs.current[index] = el;
                }}
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete={index === 0 ? 'one-time-code' : 'off'}
                maxLength={EMAIL_OTP_LENGTH}
                value={digit}
                onChange={(event) => handleDigitChange(index, event.target.value)}
                onKeyDown={(event) => handleDigitKeyDown(index, event)}
                onPaste={(event) => handleDigitPaste(index, event)}
                aria-label={`Verification digit ${index + 1} of ${EMAIL_OTP_LENGTH}`}
                aria-invalid={verifyState.fieldErrors?.token ? true : undefined}
                className={cn(
                  'h-12 w-full min-w-0 rounded-xl border bg-[var(--color-bg-card)] text-center font-mono text-lg font-semibold text-[var(--color-text-primary)] transition-all duration-150 focus:border-[var(--color-accent)] focus:outline-none focus:ring-2 sm:h-14 sm:text-xl',
                  verifyState.fieldErrors?.token
                    ? 'border-red-500 focus:border-red-500 focus:ring-red-500/15'
                    : 'border-[var(--color-border-strong)]'
                )}
              />
            ))}
          </div>
          {verifyState.fieldErrors?.token ? (
            <p className="text-xs text-red-600 dark:text-red-400" role="alert">
              {verifyState.fieldErrors.token}
            </p>
          ) : (
            <p className="text-xs leading-relaxed text-[var(--color-text-muted)]">
              Enter or paste the 6-digit code from your email. Check your spam folder if it does not arrive within a minute.
            </p>
          )}
          <input type="hidden" name="token" value={otpCode} />
        </fieldset>

        <SubmitButton pendingLabel="Verifying…" disabled={isVerifyDisabled}>
          Verify email
        </SubmitButton>
      </form>

      <div className="border-t border-[var(--color-border)] pt-5">
        <p className="mb-3 text-sm font-medium text-[var(--color-text-primary)]">
          Didn&apos;t receive a code?
        </p>

        {resendState.message ? (
          <div
            role="status"
            className={cn(
              'mb-4 rounded-xl border px-4 py-3 text-sm leading-relaxed',
              resendState.status === 'error'
                ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300'
                : 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-300'
            )}
          >
            {resendState.message}
          </div>
        ) : null}

        <form action={resendAction} className="space-y-4" noValidate>
          <input type="hidden" name="email" value={email} />

          {captchaConfigured ? (
            <div>
              <TurnstileCaptcha
                action="resend-verification"
                widgetRef={captchaWidgetRef}
                onVerify={handleVerify}
                onExpired={handleExpired}
                onError={handleError}
              />
              {captchaError ? (
                <p className="mt-2 text-xs text-red-600 dark:text-red-400" role="alert">
                  {captchaError}
                </p>
              ) : null}
              {resendState.fieldErrors?.captchaToken ? (
                <p className="mt-2 text-xs text-red-600 dark:text-red-400" role="alert">
                  {resendState.fieldErrors.captchaToken}
                </p>
              ) : null}
              <input type="hidden" name="captchaToken" value={captchaToken ?? ''} />
            </div>
          ) : null}

          <SubmitButton
            variant="outline"
            pendingLabel="Sending…"
            disabled={isResendDisabled}
          >
            {cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend verification code'}
          </SubmitButton>
        </form>
      </div>

      <p className="text-center text-sm text-[var(--color-text-tertiary)]">
        Already verified?{' '}
        <Link
          href="/login"
          className="font-semibold text-[var(--color-text-primary)] underline-offset-4 hover:underline"
        >
          Log in
        </Link>
      </p>
    </div>
  );
}
