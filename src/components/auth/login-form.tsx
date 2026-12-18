"use client";

import { useFormState } from "react-dom";
import Link from "next/link";
import { useEffect, useState } from "react";
import { signInAction, } from "@/app/(auth)/actions";
import type { AuthState } from "@shared/auth/action-state";
import { getSupabaseBrowserClient } from '@frontend/lib/supabase/client';
import { isGoogleOAuthEnabled } from "@/lib/config";
import { AuthField, PasswordField } from "./auth-field";
import { SubmitButton } from "./submit-button";
import { TurnstileCaptcha, useTurnstile } from "./turnstile";

const initialState: AuthState = { status: "idle" };

export function LoginForm({
  nextPath = "/dashboard",
  notice,
  noticeTone = "success",
}: {
  nextPath?: string;
  notice?: string;
  noticeTone?: "success" | "error";
}) {
  const [state, formAction] = useFormState(signInAction, initialState);
  const [googleError, setGoogleError] = useState<string | null>(null);
  const [googleLoading, setGoogleLoading] = useState(false);
  const googleEnabled = isGoogleOAuthEnabled();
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

  async function handleGoogleSignIn() {
    setGoogleError(null);
    setGoogleLoading(true);

    try {
      const supabase = getSupabaseBrowserClient();
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: {
          redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(nextPath)}`,
          queryParams: { prompt: "select_account" },
        },
      });

      if (error) {
        setGoogleError(
          "Google sign-in is not available yet. The Supabase Google provider must be configured in the dashboard."
        );
        setGoogleLoading(false);
      }
    } catch {
      setGoogleError(
        "Google sign-in is not available yet. The Supabase Google provider must be configured in the dashboard."
      );
      setGoogleLoading(false);
    }
  }

  const message = state.message ?? notice;

  return (
    <div className="space-y-5">
      {message ? (
        <div
          role="alert"
          className={
            state.status === "error" || (notice && noticeTone === "error")
              ? "rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300"
              : "rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-300"
          }
        >
          {message}
        </div>
      ) : null}

      {googleEnabled && (
        <>
          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={googleLoading}
            className="btn-outline w-full gap-3"
          >
            <GoogleIcon />
            {googleLoading ? "Redirecting…" : "Continue with Google"}
          </button>

          {googleError ? (
            <p className="rounded-lg bg-[var(--color-bg-secondary)] px-3 py-2 text-xs text-[var(--color-text-tertiary)]">
              {googleError}
            </p>
          ) : null}

          <div className="flex items-center gap-3">
            <div className="h-px flex-1 bg-[var(--color-border)]" />
            <span className="text-xs uppercase tracking-wider text-[var(--color-text-muted)]">or</span>
            <div className="h-px flex-1 bg-[var(--color-border)]" />
          </div>
        </>
      )}

      <form action={formAction} className="space-y-5" noValidate>
        <input type="hidden" name="next" value={nextPath} />

        <AuthField
          label="Email address"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="you@example.com"
          error={state.fieldErrors?.email}
        />

        <div>
          <PasswordField
            label="Password"
            name="password"
            autoComplete="current-password"
            error={state.fieldErrors?.password}
          />
          <div className="mt-2 text-right">
            <Link
              href="/forgot-password"
              className="text-xs font-medium text-[var(--color-text-tertiary)] underline-offset-4 hover:text-[var(--color-text-primary)] hover:underline"
            >
              Forgot password?
            </Link>
          </div>
        </div>

        {captchaConfigured && (
          <div>
            <TurnstileCaptcha
              action="login"
              widgetRef={captchaWidgetRef}
              onVerify={handleVerify}
              onExpired={handleExpired}
              onError={handleError}
            />
            {captchaError && (
              <p className="mt-2 text-sm text-red-600 dark:text-red-400" role="alert">{captchaError}</p>
            )}
            {state.fieldErrors?.captchaToken && (
              <p className="mt-2 text-sm text-red-600 dark:text-red-400" role="alert">{state.fieldErrors.captchaToken}</p>
            )}
            <input type="hidden" name="captchaToken" value={captchaToken ?? ""} />
          </div>
        )}

        <SubmitButton pendingLabel="Signing in…" disabled={isFormDisabled}>Log in</SubmitButton>
      </form>

      <p className="text-center text-sm text-[var(--color-text-tertiary)]">
        New to Crypto Fantasy League?{" "}
        <Link
          href={
            nextPath === "/dashboard"
              ? "/signup"
              : `/signup?next=${encodeURIComponent(nextPath)}`
          }
          className="font-semibold text-[var(--color-text-primary)] underline-offset-4 hover:underline"
        >
          Create an account
        </Link>
      </p>
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.54 5.54 0 01-2.4 3.63v3h3.86c2.26-2.09 3.56-5.17 3.56-8.87z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09A11.99 11.99 0 0012 24z" />
      <path fill="#FBBC05" d="M5.27 14.29a7.2 7.2 0 010-4.58V6.62H1.29a11.99 11.99 0 000 10.76l3.98-3.09z" />
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.69 1.29 6.62l3.98 3.09C6.22 6.86 8.87 4.75 12 4.75z" />
    </svg>
  );
}
