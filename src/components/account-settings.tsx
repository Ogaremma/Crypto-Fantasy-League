'use client';

import Link from 'next/link';
import { useFormState } from 'react-dom';
import { useEffect, useState } from 'react';
import { signOutAction, updateProfileAction, } from '@/app/(auth)/actions';
import type { AuthState } from '@shared/auth/action-state';
import { isSupabaseConfigured } from '@/lib/config';
import { roleLabel } from '@shared/auth/roles';
import { getSupabaseBrowserClient } from '@frontend/lib/supabase/client';
import { SubmitButton } from './auth/submit-button';
import { MfaSettings } from './auth/mfa-settings';

const initialState: AuthState = { status: 'idle' };

type AccountInfo = {
  email: string;
  emailVerified: boolean;
  username: string | null;
  displayName: string;
  role: string;
  walletStatus: string | null;
};

export function AccountSettings() {
  const [state, formAction] = useFormState(updateProfileAction, initialState);
  const [account, setAccount] = useState<AccountInfo | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;

    async function load() {
      if (!isSupabaseConfigured()) {
        if (active) setLoading(false);
        return;
      }

      try {
        const supabase = getSupabaseBrowserClient();
        const {
          data: { user },
        } = await supabase.auth.getUser();

        if (!active) return;

        if (!user) {
          setAccount(null);
          setLoading(false);
          return;
        }

        const [{ data: profile }, { data: wallet }] = await Promise.all([
          supabase
            .from('profiles')
            .select('display_name, username, role')
            .eq('id', user.id)
            .maybeSingle(),
          supabase
            .from('wallet_accounts')
            .select('status')
            .eq('user_id', user.id)
            .maybeSingle(),
        ]);

        if (!active) return;

        setAccount({
          email: user.email ?? '',
          emailVerified: Boolean(user.email_confirmed_at),
          username: profile?.username ?? null,
          displayName: profile?.display_name ?? '',
          role: profile?.role ?? 'user',
          walletStatus: wallet?.status ?? null,
        });
      } catch {
        if (active) setAccount(null);
      } finally {
        if (active) setLoading(false);
      }
    }

    load();
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <section className="card-glass p-6">
        <div className="h-6 w-40 animate-pulse rounded bg-[var(--color-bg-tertiary)]" />
      </section>
    );
  }

  if (!account) {
    return (
      <section className="card-glass p-6">
        <h2 className="text-xl font-semibold">Account</h2>
        <p className="mt-2 text-sm leading-relaxed text-[var(--color-text-tertiary)]">
          Sign in to manage your real account, username and security settings.
        </p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link href="/login?next=/settings" className="btn-primary">
            Log in
          </Link>
          <Link href="/signup" className="btn-outline">
            Create account
          </Link>
        </div>
      </section>
    );
  }

  return (
    <section id="security" className="card-glass p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="section-title">Account</h2>
          <p className="mt-1 break-all text-sm text-[var(--color-text-tertiary)]">
            Signed in as {account.email}
          </p>
        </div>
        <span className={account.emailVerified ? 'badge-success shrink-0' : 'badge-warning shrink-0'}>
          {account.emailVerified ? 'Email verified' : 'Email unverified'}
        </span>
      </div>

      <dl className="mt-5 grid gap-3 sm:grid-cols-2">
        <div className="min-w-0 rounded-xl bg-[var(--color-bg-secondary)] p-3">
          <dt className="text-xs uppercase tracking-wide text-[var(--color-text-muted)]">Username</dt>
          <dd className="mt-1 truncate text-sm font-medium">
            {account.username ? (
              <Link href={`/profile/${encodeURIComponent(account.username)}`} className="underline-offset-4 hover:underline">
                @{account.username}
              </Link>
            ) : (
              'Not set'
            )}
          </dd>
        </div>
        <div className="rounded-xl bg-[var(--color-bg-secondary)] p-3">
          <dt className="text-xs uppercase tracking-wide text-[var(--color-text-muted)]">Role</dt>
          <dd className="mt-1 text-sm font-medium">{roleLabel(account.role)}</dd>
        </div>
        <div className="rounded-xl bg-[var(--color-bg-secondary)] p-3">
          <dt className="text-xs uppercase tracking-wide text-[var(--color-text-muted)]">Wallet</dt>
          <dd className="mt-1 text-sm font-medium">
            {account.walletStatus === 'ready'
              ? 'Ready'
              : account.walletStatus
                ? 'Provisioning pending'
                : 'Not provisioned'}
          </dd>
        </div>
        <div className="rounded-xl bg-[var(--color-bg-secondary)] p-3">
          <dt className="text-xs uppercase tracking-wide text-[var(--color-text-muted)]">Security</dt>
          <dd className="mt-1 text-sm font-medium">
            <Link href="#security" className="underline-offset-4 hover:underline">
              Review security
            </Link>
          </dd>
        </div>
      </dl>

      <form action={formAction} className="mt-6 space-y-3">
        {state.message ? (
          <p
            role="status"
            className={
              state.status === 'error'
                ? 'rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300'
                : 'rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-300'
            }
          >
            {state.message}
          </p>
        ) : null}
        <div>
          <label htmlFor="account-display-name" className="label">
            Display name
          </label>
          <input
            id="account-display-name"
            name="displayName"
            defaultValue={account.displayName}
            className="input"
            required
            maxLength={40}
            aria-invalid={state.fieldErrors?.displayName ? true : undefined}
          />
          {state.fieldErrors?.displayName ? (
            <p className="mt-1.5 text-xs text-red-600 dark:text-red-400">
              {state.fieldErrors.displayName}
            </p>
          ) : null}
        </div>
        <SubmitButton className="w-auto" pendingLabel="Saving…">
          Save profile
        </SubmitButton>
      </form>

      <MfaSettings />

      <div className="mt-6 border-t border-[var(--color-border)] pt-4">
        <form action={signOutAction}>
          <button type="submit" className="btn-outline">
            Sign out
          </button>
        </form>
      </div>
    </section>
  );
}
