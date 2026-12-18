"use client";

import { useFormState } from "react-dom";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { signUpAction, } from "@/app/(auth)/actions";
import type { AuthState } from "@shared/auth/action-state";
import {
  getPasswordStrength,
  isValidUsernameFormat,
  isReservedUsername,
  sanitizeNextPath,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
} from "@shared/auth/validation";
import { AuthField, PasswordField } from "./auth-field";
import { SubmitButton } from "./submit-button";
import { TurnstileCaptcha, useTurnstile } from "./turnstile";

type Availability =
  | { state: "idle" }
  | { state: "checking" }
  | { state: "available"; demo?: boolean }
  | { state: "taken" }
  | { state: "error"; message: string };

const initialState: AuthState = { status: "idle" };

export function SignUpForm({ nextPath }: { nextPath?: string }) {
  const safeNextPath = sanitizeNextPath(nextPath);
  const [state, formAction] = useFormState(signUpAction, initialState);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [availability, setAvailability] = useState<Availability>({ state: "idle" });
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

  // Turnstile tokens are single-use; reset the widget whenever the server rejects or consumes a submission.
  useEffect(() => {
    if (state.resetCaptcha && state.attempt) {
      resetCaptcha();
    }
  }, [state.attempt, state.resetCaptcha, resetCaptcha]);

  const strength = useMemo(() => getPasswordStrength(password), [password]);

  useEffect(() => {
    const trimmed = username.trim();

    if (!trimmed) {
      setAvailability({ state: "idle" });
      return;
    }

    if (!isValidUsernameFormat(trimmed)) {
      setAvailability({ state: "idle" });
      return;
    }

    if (isReservedUsername(trimmed)) {
      setAvailability({ state: "taken" });
      return;
    }

    const controller = new AbortController();
    setAvailability({ state: "checking" });
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/username/available?u=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        const data = (await response.json()) as {
          available?: boolean;
          demo?: boolean;
          error?: string;
          message?: string;
        };

        if (!response.ok) {
          setAvailability({
            state: "error",
            message: data.error ?? data.message ?? "Could not check that username.",
          });
          return;
        }

        setAvailability(
          data.available
            ? { state: "available", demo: data.demo }
            : { state: "taken" }
        );
      } catch (error) {
        if ((error as Error).name !== "AbortError") {
          setAvailability({ state: "error", message: "Could not check that username." });
        }
      }
    }, 400);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [username]);

  const usernameError = state.fieldErrors?.username;
  const usernameHint =
    usernameError ??
    (availability.state === "available"
      ? availability.demo
        ? "Available in demo mode (not persisted)."
        : "Username is available."
      : availability.state === "taken"
        ? "That username is taken or reserved."
        : availability.state === "error"
          ? availability.message
          : `${USERNAME_MIN_LENGTH}–${USERNAME_MAX_LENGTH} characters. Letters, numbers and underscores.`);

  const hintClass =
    availability.state === "available"
      ? "text-emerald-600 dark:text-emerald-400"
      : availability.state === "taken" || availability.state === "error" || usernameError
        ? "text-red-600 dark:text-red-400"
        : undefined;

  const isFormDisabled = captchaConfigured && !captchaVerified;

  return (
    <form action={formAction} className="space-y-5" noValidate>
      <input type="hidden" name="next" value={safeNextPath} />
      {state.message ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300"
        >
          {state.message}
        </div>
      ) : null}

      <AuthField
        label="Display name"
        name="displayName"
        autoComplete="name"
        placeholder="Alex Morgan"
        error={state.fieldErrors?.displayName}
      />

      <div>
        <AuthField
          label="Username"
          name="username"
          autoComplete="username"
          placeholder="alex_morgan"
          value={username}
          onChange={setUsername}
          maxLength={USERNAME_MAX_LENGTH}
          error={usernameError}
        />
        <p className={`mt-1.5 text-xs leading-relaxed ${hintClass ?? "text-[var(--color-text-muted)]"}`}>
          {usernameHint}
        </p>
      </div>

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
          autoComplete="new-password"
          value={password}
          onChange={setPassword}
          error={state.fieldErrors?.password}
        />
        {password ? (
          <div className="mt-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[var(--color-text-muted)]">Password strength</span>
              <span className="font-medium text-[var(--color-text-secondary)]">{strength.label}</span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--color-bg-tertiary)]">
              <div
                className={
                  "h-full rounded-full transition-all duration-300 " +
                  (strength.score <= 1
                    ? "bg-red-500"
                    : strength.score === 2
                      ? "bg-amber-500"
                      : "bg-emerald-500")
                }
                style={{ width: `${Math.max(12, (strength.score / 4) * 100)}%` }}
              />
            </div>
            {strength.guidance.length > 0 ? (
              <ul className="mt-2 space-y-0.5 text-xs text-[var(--color-text-muted)]">
                {strength.guidance.slice(0, 2).map((item) => (
                  <li key={item}>· {item}</li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>

      <PasswordField
        label="Confirm password"
        name="confirmPassword"
        autoComplete="new-password"
        error={state.fieldErrors?.confirmPassword}
      />

      {captchaConfigured && (
        <div>
          <TurnstileCaptcha
            action="signup"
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

      <SubmitButton pendingLabel="Creating account…" disabled={isFormDisabled}>
        Create account
      </SubmitButton>

      <p className="text-center text-xs leading-relaxed text-[var(--color-text-muted)]">
        By creating an account you agree to the platform terms. This is a test environment; no
        real funds are accepted.
      </p>

      <p className="text-center text-sm text-[var(--color-text-tertiary)]">
        Already have an account?{" "}
        <Link
          href={
            safeNextPath === "/dashboard"
              ? "/login"
              : `/login?next=${encodeURIComponent(safeNextPath)}`
          }
          className="font-semibold text-[var(--color-text-primary)] underline-offset-4 hover:underline"
        >
          Log in
        </Link>
      </p>
    </form>
  );
}