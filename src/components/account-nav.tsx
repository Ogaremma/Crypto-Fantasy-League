'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { signOutAction } from '@/app/(auth)/actions';
import { isAdminRole, roleLabel } from '@shared/auth/roles';
import { cn } from '@/lib/utils';
import { useOnboardingTour } from './onboarding-tour';

type Account = {
  email: string;
  displayName: string;
  username: string | null;
  role: string | null;
};

/**
 * Lightweight client-side Supabase configuration check using statically inlined
 * NEXT_PUBLIC_* literals so AppHeader/AccountNav never pulls Zod (`@/lib/config`)
 * into every route's First Load JS bundle.
 */
function hasClientSupabaseConfig(): boolean {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return false;
  if (key === 'dummy-key-for-build') return false;
  return true;
}

/**
 * `@supabase/ssr` stores browser-readable auth session cookies with an `sb-` prefix.
 * When no `sb-` cookie exists, the visitor is unauthenticated and we avoid downloading
 * the `@supabase/supabase-js` client chunk or issuing an unnecessary auth round-trip.
 */
function hasBrowserSessionCookie(): boolean {
  if (typeof document === 'undefined') return false;
  return /(?:^|;\s*)sb-[^=]+=/i.test(document.cookie || '');
}

// Module-level cache + in-flight dedup prevents flashing skeletons and duplicate
// Supabase auth/profile requests on every route transition.
const ACCOUNT_CACHE_TTL_MS = 60_000;
let cachedAccountState: { resolved: boolean; account: Account | null; fetchedAtMs: number } = {
  resolved: false,
  account: null,
  fetchedAtMs: 0,
};
let inFlightAccountPromise: Promise<Account | null> | null = null;

async function fetchBrowserAccount(force = false): Promise<Account | null> {
  if (!hasClientSupabaseConfig()) {
    cachedAccountState = { resolved: true, account: null, fetchedAtMs: Date.now() };
    return null;
  }

  if (!force && !hasBrowserSessionCookie()) {
    cachedAccountState = { resolved: true, account: null, fetchedAtMs: Date.now() };
    return null;
  }

  const now = Date.now();
  if (!force && cachedAccountState.resolved && now - cachedAccountState.fetchedAtMs < ACCOUNT_CACHE_TTL_MS) {
    return cachedAccountState.account;
  }

  if (!force && inFlightAccountPromise) {
    return inFlightAccountPromise;
  }

  const run = (async (): Promise<Account | null> => {
    try {
      const { getSupabaseBrowserClient } = await import('@frontend/lib/supabase/client');
      const supabase = getSupabaseBrowserClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();

      if (!user) {
        cachedAccountState = { resolved: true, account: null, fetchedAtMs: Date.now() };
        return null;
      }

      const { data: profile } = await supabase
        .from('profiles')
        .select('display_name, username, role')
        .eq('id', user.id)
        .maybeSingle();

      const resolvedAccount: Account = {
        email: user.email ?? '',
        displayName: profile?.display_name ?? '',
        username: profile?.username ?? null,
        role: profile?.role ?? 'user',
      };
      cachedAccountState = { resolved: true, account: resolvedAccount, fetchedAtMs: Date.now() };
      return resolvedAccount;
    } catch {
      cachedAccountState = { resolved: true, account: null, fetchedAtMs: Date.now() };
      return null;
    } finally {
      inFlightAccountPromise = null;
    }
  })();

  inFlightAccountPromise = run;
  return run;
}

function initialsFor(account: Account) {
  const source = account.displayName || account.username || account.email || '?';
  return source
    .split(/[\s@._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');
}

export function AccountNav({
  compact = false,
  variant = 'app',
}: {
  compact?: boolean;
  variant?: 'app' | 'landing';
}) {
  // The first render must match SSR; apply the client cache in the effect.
  const [account, setAccount] = useState<Account | null>(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const { replay: replayTour } = useOnboardingTour();

  useEffect(() => {
    let active = true;
    let subscription: { unsubscribe: () => void } | null = null;

    async function load(force = false) {
      const next = await fetchBrowserAccount(force);
      if (!active) return;
      setAccount(next);
      setLoading(false);
    }

    load(false);

    if (hasClientSupabaseConfig() && hasBrowserSessionCookie()) {
      import('@frontend/lib/supabase/client')
        .then(({ getSupabaseBrowserClient }) => {
          if (!active) return;
          const supabase = getSupabaseBrowserClient();
          const { data } = supabase.auth.onAuthStateChange((event: string) => {
            if (event === 'INITIAL_SESSION') return;
            if (event === 'SIGNED_OUT') {
              cachedAccountState = { resolved: true, account: null, fetchedAtMs: Date.now() };
              if (active) {
                setAccount(null);
                setLoading(false);
              }
              return;
            }
            load(true);
          });
          subscription = data.subscription;
        })
        .catch(() => {
          // Ignore auth listener failures in unconfigured environments.
        });
    }

    return () => {
      active = false;
      subscription?.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!open) return;

    function handlePointerDown(event: MouseEvent | TouchEvent) {
      if (!containerRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setOpen(false);
    }

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);

    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  if (loading) {
    return (
      <div
        className={cn(
          'h-10 animate-pulse rounded-xl bg-[var(--color-bg-tertiary)]',
          compact ? 'w-10' : 'w-28'
        )}
        aria-hidden="true"
      />
    );
  }

  if (!account) {
    if (variant === 'landing') {
      return (
        <div className="flex items-center gap-2">
          <Link href="/build-squad" className="btn-primary px-3.5 py-2 text-xs sm:px-5 sm:py-2.5 sm:text-sm">
            Build Team
          </Link>
        </div>
      );
    }
    return (
      <div className="flex items-center gap-2">
        <Link href="/login" className="btn-outline hidden sm:inline-flex">
          Log in
        </Link>
        <Link href="/signup" className="btn-primary px-3.5 py-2 text-xs sm:px-5 sm:py-2.5 sm:text-sm">
          <span className="hidden sm:inline">Create account</span>
          <span className="sm:hidden">Sign up</span>
        </Link>
      </div>
    );
  }

  const label = account.displayName || account.username || account.email || 'Account';
  const admin = isAdminRole(account.role);

  return (
    <div className="relative" ref={containerRef}>
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className="flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] py-1.5 pl-1.5 pr-2.5 text-left transition-colors hover:bg-[var(--color-bg-tertiary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] sm:pr-3"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="Open account menu"
      >
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--color-accent)] text-xs font-bold text-[var(--color-bg-primary)]">
          {initialsFor(account) || '?'}
        </span>
        {!compact ? (
          <span className="hidden max-w-[9rem] truncate text-sm font-medium sm:block">{label}</span>
        ) : null}
        <svg className="h-4 w-4 shrink-0 text-[var(--color-text-tertiary)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      {open ? (
        <div
          role="menu"
          className="absolute right-0 z-50 mt-2 w-60 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-primary)] shadow-xl"
        >
          <div className="border-b border-[var(--color-border)] px-4 py-3">
            <p className="truncate text-sm font-semibold">{label}</p>
            {account.username ? (
              <p className="truncate text-xs text-[var(--color-text-tertiary)]">@{account.username}</p>
            ) : null}
            <p className="mt-0.5 truncate text-xs text-[var(--color-text-muted)]">{account.email}</p>
            <span className="badge-neutral mt-2">{roleLabel(account.role)}</span>
          </div>

          <div className="p-1.5">
            <MenuLink href="/dashboard">Dashboard</MenuLink>
            <MenuLink href="/wallet">Wallet &amp; USDC</MenuLink>
            {account.username ? (
              <MenuLink href={`/profile/${encodeURIComponent(account.username)}`}>Public profile</MenuLink>
            ) : null}
            <MenuLink href="/entries">My entries</MenuLink>
            <MenuLink href="/settings">Settings</MenuLink>
            <MenuLink href="/help">Help &amp; Rules</MenuLink>
            {admin ? <MenuLink href="/admin">Admin</MenuLink> : null}
            <hr className="my-1.5 border-[var(--color-border)]" />
            <button
              type="button"
              role="menuitem"
              onClick={() => { setOpen(false); replayTour(); }}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm font-medium text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-bg-secondary)] hover:text-[var(--color-text-primary)]"
            >
              <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.663 17h4.673M12 3v1m6.364 1.636l-.707.707M21 12h-1M4 12H3m3.343-5.657l-.707-.707m2.828 9.9a5 5 0 117.072 0l-.548.547A3.374 3.374 0 0014 18.469V19a2 2 0 11-4 0v-.364c0-.505.225-1.02.588-1.342C7.994 18.199 7 17.05 7 15.55V11.592c0-.734.523-1.357 1.253-1.485.727-.127 1.507-.194 2.288-.043z" />
              </svg>
              <span>Replay Guide</span>
            </button>
          </div>

          <form action={signOutAction} className="border-t border-[var(--color-border)] p-1.5">
            <button
              type="submit"
              role="menuitem"
              className="w-full rounded-lg px-3 py-2 text-left text-sm font-medium text-red-600 transition-colors hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
            >
              Sign out
            </button>
          </form>
        </div>
      ) : null}
    </div>
  );
}

function MenuLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      role="menuitem"
      onClick={() => undefined}
      className="block rounded-lg px-3 py-2 text-sm font-medium text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-bg-secondary)] hover:text-[var(--color-text-primary)]"
    >
      {children}
    </Link>
  );
}
