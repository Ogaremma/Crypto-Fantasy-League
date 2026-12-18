'use client';

import { useState } from 'react';
import Link from 'next/link';
import { ThemeToggleCompact } from '@/components/theme-toggle';
import { AccountNav } from '@/components/account-nav';
import { cn } from '@/lib/utils';

export type AppNavKey =
  | 'dashboard'
  | 'competitions'
  | 'build-squad'
  | 'leaderboard'
  | 'entries'
  | 'wallet'
  | 'settings'
  | 'prize-calculator';

const APP_NAV_LINKS: Array<{ key: AppNavKey; href: string; label: string; desktopDefault?: boolean }> = [
  { key: 'dashboard', href: '/dashboard', label: 'Dashboard', desktopDefault: true },
  { key: 'competitions', href: '/competitions', label: 'Competitions', desktopDefault: true },
  { key: 'build-squad', href: '/build-squad', label: 'Build Squad', desktopDefault: true },
  { key: 'leaderboard', href: '/leaderboard', label: 'Leaderboard', desktopDefault: true },
  { key: 'entries', href: '/entries', label: 'My Entries', desktopDefault: true },
  { key: 'wallet', href: '/wallet', label: 'Wallet', desktopDefault: true },
  { key: 'settings', href: '/settings', label: 'Settings', desktopDefault: false },
];

const LANDING_NAV_LINKS = [
  { href: '/build-squad', label: 'Build Squad', anchor: false },
  { href: '/competitions', label: 'Competitions', anchor: false },
  { href: '/leaderboard', label: 'Leaderboard', anchor: false },
  { href: '#how-it-works', label: 'How to Play', anchor: true },
  { href: '/help', label: 'Rules', anchor: false },
];

export function AppHeader({
  active,
  variant = 'app',
  showDemoBadge = false,
  compactAccount = false,
  extraDesktopLink,
}: {
  active?: AppNavKey;
  variant?: 'app' | 'landing';
  showDemoBadge?: boolean;
  compactAccount?: boolean;
  extraDesktopLink?: { key: AppNavKey; href: string; label: string };
}) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const desktopLinks =
    variant === 'app'
      ? [
          ...APP_NAV_LINKS.filter((l) => l.desktopDefault || l.key === active),
          ...(extraDesktopLink && !APP_NAV_LINKS.some((l) => l.key === extraDesktopLink.key)
            ? [extraDesktopLink]
            : []),
        ]
      : [];

  return (
    <header
      className={cn(
        'sticky top-0 z-50 border-b',
        variant === 'landing'
          ? 'border-white/10 bg-[var(--color-bg-primary)]/85 backdrop-blur-xl'
          : 'glass border-[var(--color-border)]'
      )}
    >
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div
          className={cn(
            'flex items-center justify-between gap-2 sm:gap-4',
            variant === 'landing' ? 'h-16 sm:h-20' : 'h-16'
          )}
        >
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen((current) => !current)}
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] text-[var(--color-text-primary)] transition-colors hover:bg-[var(--color-bg-tertiary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-accent)] md:hidden"
              aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileOpen}
            >
              {mobileOpen ? (
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              ) : (
                <svg className="h-5 w-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 7h16M4 12h16M4 17h16" />
                </svg>
              )}
            </button>

            <Link
              href="/"
              className="group flex min-w-0 items-center gap-2.5 sm:gap-3"
              aria-label="Crypto Fantasy League Home"
            >
              {variant === 'landing' ? (
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.03] transition-transform duration-300 group-hover:scale-[1.02] sm:h-10 sm:w-10">
                  <svg className="h-5 w-5" viewBox="0 0 32 32" fill="none" aria-hidden="true">
                    <circle cx="16" cy="16" r="12" stroke="currentColor" strokeWidth="1.8" />
                    <path d="M16 8L22 14V22L16 28L10 22V14L16 8Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
                    <path d="M16 14V22" stroke="currentColor" strokeWidth="1.8" />
                  </svg>
                </span>
              ) : (
                <svg
                  className="h-8 w-8 shrink-0 sm:h-9 sm:w-9"
                  viewBox="0 0 32 32"
                  fill="none"
                  xmlns="http://www.w3.org/2000/svg"
                  aria-hidden="true"
                >
                  <circle cx="16" cy="16" r="14" stroke="currentColor" strokeWidth="2" />
                  <path d="M16 8L22 14V22L16 28L10 22V14L16 8Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
                  <path d="M16 14V22" stroke="currentColor" strokeWidth="2" />
                  <path d="M10 14L16 22" stroke="currentColor" strokeWidth="2" />
                  <path d="M22 14L16 22" stroke="currentColor" strokeWidth="2" />
                </svg>
              )}
              <span
                className={cn(
                  'truncate tracking-tight',
                  variant === 'landing'
                    ? 'text-sm font-semibold sm:text-base'
                    : 'text-base font-bold sm:text-xl'
                )}
              >
                <span className="sm:hidden">CFL</span>
                <span className="hidden sm:inline">Crypto Fantasy League</span>
              </span>
            </Link>
          </div>

          {variant === 'landing' ? (
            <nav
              className="hidden items-center gap-8 text-sm text-[var(--color-text-secondary)] md:flex"
              aria-label="Primary"
            >
              {LANDING_NAV_LINKS.map((item) =>
                item.anchor ? (
                  <a
                    key={item.href}
                    href={item.href}
                    className="transition-colors duration-200 hover:text-[var(--color-text-primary)]"
                  >
                    {item.label}
                  </a>
                ) : (
                  <Link
                    key={item.href}
                    href={item.href}
                    className="transition-colors duration-200 hover:text-[var(--color-text-primary)]"
                  >
                    {item.label}
                  </Link>
                )
              )}
            </nav>
          ) : (
            <nav className="hidden items-center gap-5 lg:gap-6 md:flex" aria-label="Primary">
              {desktopLinks.map((link) => {
                const isActive = active === link.key;
                return (
                  <Link
                    key={link.key}
                    href={link.href}
                    className={cn(
                      'whitespace-nowrap text-sm transition-colors',
                      isActive
                        ? 'font-semibold text-[var(--color-text-primary)]'
                        : 'font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
                    )}
                    aria-current={isActive ? 'page' : undefined}
                  >
                    {link.label}
                  </Link>
                );
              })}
            </nav>
          )}

          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <ThemeToggleCompact />
            {showDemoBadge ? (
              <div className="hidden items-center gap-2 rounded-xl bg-[var(--color-accent-muted)] px-3 py-1.5 text-xs font-medium text-[var(--color-accent)] lg:flex">
                DEMO MODE
              </div>
            ) : null}
            <AccountNav compact={compactAccount} variant={variant} />
          </div>
        </div>
      </div>

      {mobileOpen ? (
        <nav
          className="border-t border-[var(--color-border)] bg-[var(--color-bg-primary)] px-4 py-3 md:hidden"
          aria-label="Mobile navigation"
        >
          <div className="flex flex-col gap-1">
            {variant === 'landing' ? (
              LANDING_NAV_LINKS.map((item) =>
                item.anchor ? (
                  <a
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    className="rounded-xl px-3.5 py-2.5 text-sm font-medium text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-bg-secondary)] hover:text-[var(--color-text-primary)]"
                  >
                    {item.label}
                  </a>
                ) : (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileOpen(false)}
                    className="rounded-xl px-3.5 py-2.5 text-sm font-medium text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-bg-secondary)] hover:text-[var(--color-text-primary)]"
                  >
                    {item.label}
                  </Link>
                )
              )
            ) : (
              APP_NAV_LINKS.map((link) => {
                const isActive = active === link.key;
                return (
                  <Link
                    key={link.key}
                    href={link.href}
                    onClick={() => setMobileOpen(false)}
                    className={cn(
                      'rounded-xl px-3.5 py-2.5 text-sm font-medium transition-colors',
                      isActive
                        ? 'bg-[var(--color-bg-secondary)] font-semibold text-[var(--color-text-primary)]'
                        : 'text-[var(--color-text-secondary)] hover:bg-[var(--color-bg-secondary)] hover:text-[var(--color-text-primary)]'
                    )}
                    aria-current={isActive ? 'page' : undefined}
                  >
                    {link.label}
                  </Link>
                );
              })
            )}
          </div>
        </nav>
      ) : null}
    </header>
  );
}
