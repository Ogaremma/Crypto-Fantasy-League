'use client';

import { useFormState } from 'react-dom';
import { useEffect, useMemo, useState } from 'react';
import { completeOnboardingAction, } from '@/app/(auth)/actions';
import type { AuthState } from '@shared/auth/action-state';
import {
  isValidUsernameFormat,
  isReservedUsername,
  sanitizeNextPath,
  USERNAME_MAX_LENGTH,
  USERNAME_MIN_LENGTH,
} from '@shared/auth/validation';
import { AuthField } from './auth-field';
import { SubmitButton } from './submit-button';

const initialState: AuthState = { status: 'idle' };

type Availability =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'available'; demo?: boolean }
  | { state: 'taken' }
  | { state: 'error'; message: string };

export function OnboardingForm({
  initialUsername = '',
  initialDisplayName = '',
  nextPath,
}: {
  initialUsername?: string;
  initialDisplayName?: string;
  nextPath?: string;
}) {
  const safeNextPath = sanitizeNextPath(nextPath);
  const [state, formAction] = useFormState(completeOnboardingAction, initialState);
  const [username, setUsername] = useState(initialUsername);
  const [displayName, setDisplayName] = useState(initialDisplayName);
  const [availability, setAvailability] = useState<Availability>({ state: 'idle' });

  const initials = useMemo(() => {
    const source = displayName.trim() || username.trim() || '?';
    return source
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase())
      .join('');
  }, [displayName, username]);

  useEffect(() => {
    const trimmed = username.trim();

    if (!trimmed || trimmed.toLowerCase() === initialUsername.toLowerCase()) {
      setAvailability({ state: 'idle' });
      return;
    }

    if (!isValidUsernameFormat(trimmed)) {
      setAvailability({ state: 'idle' });
      return;
    }

    if (isReservedUsername(trimmed)) {
      setAvailability({ state: 'taken' });
      return;
    }

    const controller = new AbortController();
    setAvailability({ state: 'checking' });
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
            state: 'error',
            message: data.error ?? data.message ?? 'Could not check that username.',
          });
          return;
        }

        setAvailability(data.available ? { state: 'available', demo: data.demo } : { state: 'taken' });
      } catch (error) {
        if ((error as Error).name !== 'AbortError') {
          setAvailability({ state: 'error', message: 'Could not check that username.' });
        }
      }
    }, 400);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [username, initialUsername]);

  const usernameError = state.fieldErrors?.username;
  const hint =
    usernameError ??
    (availability.state === 'available'
      ? availability.demo
        ? 'Available in demo mode (not persisted).'
        : 'Username is available.'
      : availability.state === 'taken'
        ? 'That username is taken or reserved.'
        : availability.state === 'error'
          ? availability.message
          : `${USERNAME_MIN_LENGTH}–${USERNAME_MAX_LENGTH} characters. Letters, numbers and underscores.`);

  const hintClass =
    availability.state === 'available'
      ? 'text-emerald-600 dark:text-emerald-400'
      : availability.state === 'taken' || availability.state === 'error' || usernameError
        ? 'text-red-600 dark:text-red-400'
        : 'text-[var(--color-text-muted)]';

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

      <div className="flex items-center gap-3.5 rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-4 sm:gap-4">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--color-accent)] text-base font-bold text-[var(--color-bg-primary)] sm:h-14 sm:w-14 sm:text-lg">
          {initials || '?'}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{displayName || 'Your display name'}</p>
          <p className="truncate text-xs text-[var(--color-text-tertiary)]">
            @{username || 'username'}
          </p>
        </div>
      </div>

      <AuthField
        label="Display name"
        name="displayName"
        autoComplete="name"
        placeholder="Alex Morgan"
        value={displayName}
        onChange={setDisplayName}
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
        <p className={`mt-1.5 text-xs ${hintClass}`}>{hint}</p>
      </div>

      <SubmitButton pendingLabel="Saving…">Complete profile</SubmitButton>
    </form>
  );
}
