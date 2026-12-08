import Link from 'next/link';
import type { ReactNode } from 'react';
import { ThemeToggleCompact } from '@/components/theme-toggle';

export function AuthShell({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)] text-[var(--color-text-primary)]">
      <div className="grid min-h-screen lg:grid-cols-2">
        <aside className="relative hidden overflow-hidden border-r border-[var(--color-border)] bg-[#080808] p-10 text-white lg:flex lg:flex-col lg:justify-between">
          <div className="absolute inset-0 bg-grid opacity-[0.12]" aria-hidden="true" />
          <div className="relative">
            <Link href="/" className="inline-flex items-center gap-3" aria-label="Crypto Fantasy League home">
              <BrandMark />
              <span className="text-lg font-bold tracking-tight">Crypto Fantasy League</span>
            </Link>
          </div>

          <div className="relative max-w-md">
            <p className="mb-4 text-xs font-semibold uppercase tracking-[0.22em] text-white/50">
              Fantasy crypto competitions
            </p>
            <h1 className="text-4xl font-semibold leading-tight tracking-tight">
              Build a squad. Compete daily. Win with conviction.
            </h1>
            <p className="mt-6 text-sm leading-relaxed text-white/60">
              A professional fantasy sports experience for crypto markets. No browser extension or
              wallet setup required to create your account.
            </p>
          </div>

          <div className="relative flex items-center justify-between text-xs text-white/40">
            <span>Base Sepolia · Test environment</span>
            <span>USDC only</span>
          </div>
        </aside>

        <main className="flex min-h-screen min-w-0 flex-col">
          <header className="flex h-14 items-center justify-between px-4 sm:h-16 sm:px-8">
            <Link href="/" className="flex min-w-0 items-center gap-2 lg:invisible" aria-label="Crypto Fantasy League home">
              <BrandMark />
              <span className="truncate text-sm font-bold tracking-tight">CFL</span>
            </Link>
            <ThemeToggleCompact />
          </header>

          <div className="flex flex-1 items-center justify-center px-4 py-6 sm:px-8 sm:py-10">
            <div className="w-full max-w-md min-w-0 animate-slide-up">
              <div className="mb-6 sm:mb-8">
                <h2 className="text-2xl font-semibold leading-tight tracking-tight sm:text-3xl">{title}</h2>
                <p className="mt-2.5 text-sm leading-relaxed text-[var(--color-text-tertiary)] sm:text-[15px]">
                  {subtitle}
                </p>
              </div>
              {children}
              {footer ? <div className="mt-7 text-sm text-[var(--color-text-tertiary)] sm:mt-8">{footer}</div> : null}
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}

export function BrandMark() {
  return (
    <svg
      className="h-8 w-8"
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
  );
}
