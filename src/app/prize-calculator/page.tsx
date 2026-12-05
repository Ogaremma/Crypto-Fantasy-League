'use client';

import { PrizeCalculator } from '@/components/calculator/PrizeCalculator';
import { ThemeToggleCompact } from '@/components/theme-toggle';
import { AccountNav } from '@/components/account-nav';
import Link from 'next/link';

export default function PrizeCalculatorPage() {
  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <header className="sticky top-0 z-50 glass border-b border-[var(--color-border)]">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex h-16 items-center justify-between">
            <Link href="/" className="flex items-center gap-3" aria-label="Crypto Fantasy League Home">
              <svg className="h-9 w-9" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <circle cx="16" cy="16" r="14" stroke="currentColor" strokeWidth="2"/>
                <path d="M16 8L22 14V22L16 28L10 22V14L16 8Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/>
                <path d="M16 14V22" stroke="currentColor" strokeWidth="2"/>
                <path d="M10 14L16 22" stroke="currentColor" strokeWidth="2"/>
                <path d="M22 14L16 22" stroke="currentColor" strokeWidth="2"/>
              </svg>
              <span className="font-bold text-xl tracking-tight">Crypto Fantasy League</span>
            </Link>

            <nav className="hidden md:flex items-center gap-6">
              <Link href="/dashboard" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Dashboard</Link>
              <Link href="/competitions" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Competitions</Link>
              <Link href="/build-squad" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Build Squad</Link>
              <Link href="/leaderboard" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Leaderboard</Link>
              <Link href="/entries" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">My Entries</Link>
              <Link href="/prize-calculator" className="text-sm font-medium text-[var(--color-text-primary)] font-semibold">Prize Calculator</Link>
            </nav>

            <div className="flex items-center gap-3">
              <ThemeToggleCompact />
              <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[var(--color-accent-muted)] text-[var(--color-accent)] text-xs font-medium">
                DEMO MODE
              </div>
              <AccountNav />
            </div>
          </div>
        </div>
      </header>

      <main className="pt-8 pb-16">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
          <div className="mb-8">
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--color-text-primary)] mb-2">Prize Calculator</h1>
            <p className="text-[var(--color-text-secondary)]">Calculate prize distributions for demo competitions. Adjust parameters to see how payouts change.</p>
            <div className="mt-3 inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[var(--color-warning-bg)] text-[var(--color-warning)] text-xs font-medium">
              <span className="w-1.5 h-1.5 rounded-full bg-[var(--color-warning)]" aria-hidden="true"></span>
              DEMO MODE — Calculations are illustrative only
            </div>
          </div>

          <PrizeCalculator />
        </div>
      </main>

      <footer className="border-t border-[var(--color-border)] bg-[var(--color-bg-secondary)] py-8">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <p className="text-sm text-[var(--color-text-muted)]">
              Built on Base Sepolia. Not financial advice. Testnet only during development.
            </p>
            <div className="flex items-center gap-4">
              <ThemeToggleCompact />
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}