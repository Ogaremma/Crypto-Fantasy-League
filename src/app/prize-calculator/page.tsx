'use client';

import { PrizeCalculator } from '@/components/calculator/PrizeCalculator';
import { ThemeToggleCompact } from '@/components/theme-toggle';
import { AppHeader } from '@/components/app-header';

export default function PrizeCalculatorPage() {
  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <AppHeader
        active="prize-calculator"
        showDemoBadge
        extraDesktopLink={{ key: 'prize-calculator', href: '/prize-calculator', label: 'Prize Calculator' }}
      />

      <main className="py-6 sm:pt-8 sm:pb-16">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
          <div className="mb-6 sm:mb-8">
            <h1 className="page-title">Prize Calculator</h1>
            <p className="page-subtitle">Calculate prize distributions for demo competitions. Adjust parameters to see how payouts change.</p>
            <div className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-[var(--color-warning-bg)] px-3 py-1 text-xs font-medium text-[var(--color-warning)]">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--color-warning)]" aria-hidden="true"></span>
              DEMO MODE — Calculations are illustrative only
            </div>
          </div>

          <PrizeCalculator />
        </div>
      </main>

      <footer className="border-t border-[var(--color-border)] bg-[var(--color-bg-secondary)] py-8">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col items-center justify-between gap-4 text-center sm:flex-row sm:text-left">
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