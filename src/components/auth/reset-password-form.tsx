'use client';

import { useFormState } from 'react-dom';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { resetPasswordAction, } from '@/app/(auth)/actions';
import type { AuthState } from '@shared/auth/action-state';
import { getPasswordStrength } from '@shared/auth/validation';
import { PasswordField } from './auth-field';
import { SubmitButton } from './submit-button';

const initialState: AuthState = { status: 'idle' };

export function ResetPasswordForm() {
  const [state, formAction] = useFormState(resetPasswordAction, initialState);
  const [password, setPassword] = useState('');
  const strength = useMemo(() => getPasswordStrength(password), [password]);

  return (
    <form action={formAction} className="space-y-5" noValidate>
      {state.message ? (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300"
        >
          {state.message}
        </div>
      ) : null}

      <div>
        <PasswordField
          label="New password"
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
                  'h-full rounded-full transition-all duration-300 ' +
                  (strength.score <= 1
                    ? 'bg-red-500'
                    : strength.score === 2
                      ? 'bg-amber-500'
                      : 'bg-emerald-500')
                }
                style={{ width: `${Math.max(12, (strength.score / 4) * 100)}%` }}
              />
            </div>
          </div>
        ) : null}
      </div>

      <PasswordField
        label="Confirm new password"
        name="confirmPassword"
        autoComplete="new-password"
        error={state.fieldErrors?.confirmPassword}
      />

      <SubmitButton pendingLabel="Updating…">Update password</SubmitButton>

      <p className="text-center text-sm text-[var(--color-text-tertiary)]">
        <Link href="/login" className="font-semibold text-[var(--color-text-primary)] underline-offset-4 hover:underline">
          Back to login
        </Link>
      </p>
    </form>
  );
}
