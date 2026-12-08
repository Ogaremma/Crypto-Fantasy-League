"use client";

import { useEffect } from "react";
import { useFormState } from "react-dom";
import Link from "next/link";
import { requestPasswordResetAction, } from "@/app/(auth)/actions";
import type { AuthState } from "@shared/auth/action-state";
import { AuthField } from "./auth-field";
import { SubmitButton } from "./submit-button";
import { TurnstileCaptcha, useTurnstile } from "./turnstile";

const initialState: AuthState = { status: "idle" };

export function ForgotPasswordForm() {
  const [state, formAction] = useFormState(requestPasswordResetAction, initialState);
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
  const isFormDisabled = captchaConfigured && !captchaVerified;

  useEffect(() => {
    if (state.resetCaptcha && state.attempt) {
      resetCaptcha();
    }
  }, [state.attempt, state.resetCaptcha, resetCaptcha]);

  return (
    <form action={formAction} className="space-y-5" noValidate>
      {state.message ? (
        <div
          role="status"
          className={
            state.status === "error"
              ? "rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300"
              : "rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-300"
          }
        >
          {state.message}
        </div>
      ) : null}
      <AuthField
        label="Email address"
        name="email"
        type="email"
        autoComplete="email"
        placeholder="you@example.com"
        error={state.fieldErrors?.email}
      />

        {captchaConfigured && (
          <div>
            <TurnstileCaptcha
              action="forgot-password"
              widgetRef={captchaWidgetRef}
              onVerify={handleVerify}
              onExpired={handleExpired}
              onError={handleError}
            />
          {captchaError && (
            <p className="mt-2 text-sm text-red-600 dark:text-red-400" role="alert">
              {captchaError}
            </p>
          )}
          {state.fieldErrors?.captchaToken && (
            <p className="mt-2 text-sm text-red-600 dark:text-red-400" role="alert">
              {state.fieldErrors.captchaToken}
            </p>
          )}
          <input type="hidden" name="captchaToken" value={captchaToken ?? ""} />
        </div>
      )}

      <SubmitButton pendingLabel="Sending…" disabled={isFormDisabled}>Send reset link</SubmitButton>

      <p className="text-center text-sm text-[var(--color-text-tertiary)]">
        Remembered your password?{" "}
        <Link href="/login" className="font-semibold text-[var(--color-text-primary)] underline-offset-4 hover:underline">
          Back to login
        </Link>
      </p>
    </form>
  );
}