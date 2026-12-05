import Link from 'next/link';
import { ThemeToggleCompact } from '@/components/theme-toggle';
import { AccountNav } from '@/components/account-nav';

const STEPS = [
  {
    title: 'Build Your Squad',
    description: 'Pick five coins across L1, L2, DeFi, Gaming and RWA. Every choice has to earn its place.',
  },
  {
    title: 'Enter a Competition',
    description: 'Join an open daily or weekly contest when live registration is available.',
  },
  {
    title: 'Compete',
    description: 'Track real market performance, climb the leaderboard, and let your captain make the difference.',
  },
] as const;

const PREVIEW = [
  { category: 'L1', name: 'Ethereum', symbol: 'ETH', fp: 200, captain: true },
  { category: 'L2', name: 'Arbitrum', symbol: 'ARB', fp: 120, captain: false },
  { category: 'DeFi', name: 'Uniswap', symbol: 'UNI', fp: 140, captain: false },
  { category: 'Gaming', name: 'The Sandbox', symbol: 'SAND', fp: 100, captain: false },
  { category: 'RWA', name: 'Open slot', symbol: '—', fp: null, captain: false },
] as const;

export default function HomePage() {
  return (
    <main className="min-h-screen bg-[var(--color-bg-primary)] text-[var(--color-text-primary)]">
      <header className="sticky top-0 z-50 border-b border-white/10 bg-[var(--color-bg-primary)]/80 backdrop-blur-xl">
        <div className="mx-auto flex h-20 max-w-7xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <Link href="/" className="group flex items-center gap-3" aria-label="Crypto Fantasy League home">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-white/10 bg-white/[0.03] transition-transform duration-300 group-hover:scale-[1.02]">
              <svg className="h-5 w-5" viewBox="0 0 32 32" fill="none" aria-hidden="true">
                <circle cx="16" cy="16" r="12" stroke="currentColor" strokeWidth="1.8" />
                <path d="M16 8L22 14V22L16 28L10 22V14L16 8Z" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" />
                <path d="M16 14V22" stroke="currentColor" strokeWidth="1.8" />
              </svg>
            </span>
            <span className="text-sm font-semibold tracking-[0.01em] sm:text-base">Crypto Fantasy League</span>
          </Link>

          <nav className="hidden items-center gap-8 text-sm text-[var(--color-text-secondary)] md:flex" aria-label="Primary">
            <a href="#how-it-works" className="transition-colors duration-200 hover:text-[var(--color-text-primary)]">How it works</a>
            <Link href="/competitions" className="transition-colors duration-200 hover:text-[var(--color-text-primary)]">Competitions</Link>
            <Link href="/leaderboard" className="transition-colors duration-200 hover:text-[var(--color-text-primary)]">Leaderboard</Link>
          </nav>

          <div className="flex items-center gap-3">
            <ThemeToggleCompact />
            <AccountNav />
          </div>
        </div>
      </header>

      <section className="relative overflow-hidden border-b border-white/10">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(255,255,255,0.06),transparent_55%)]" aria-hidden="true" />
        <div className="mx-auto grid max-w-7xl gap-14 px-4 py-16 sm:px-6 sm:py-20 lg:grid-cols-[1.02fr_0.98fr] lg:items-end lg:gap-16 lg:px-8 lg:py-24">
          <div className="max-w-2xl motion-safe:animate-[fadeUp_700ms_ease-out_both]">
            <p className="mb-6 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-4 py-1.5 text-xs font-medium tracking-wide text-[var(--color-text-secondary)]">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400/80" aria-hidden="true" />
              Fantasy crypto, built for real market moments
            </p>
            <h1 className="text-4xl font-semibold leading-[1.05] tracking-tight sm:text-5xl lg:text-7xl">
              Build a squad.
              <span className="mt-2 block text-[var(--color-text-secondary)]">Play the market.</span>
            </h1>
            <p className="mt-7 max-w-xl text-base leading-relaxed text-[var(--color-text-secondary)] sm:text-lg">
              Pick five cryptocurrencies, name your captain, and compete in fantasy contests scored by real-world price performance.
            </p>
            <div className="mt-10 flex flex-wrap items-center gap-4">
              <Link href="/signup" className="btn-primary btn-lg min-w-[160px] justify-center shadow-[0_0_0_1px_rgba(255,255,255,0.06)] transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[0_10px_30px_rgba(0,0,0,0.25)] active:translate-y-0">
                Start Playing
              </Link>
              <a href="#preview" className="btn-outline btn-lg min-w-[160px] justify-center transition-all duration-300 hover:-translate-y-0.5 hover:bg-white/[0.04] active:translate-y-0">
                Explore the game
              </a>
            </div>
            <div className="mt-12 flex flex-wrap gap-x-8 gap-y-3 text-sm text-[var(--color-text-muted)]">
              <span className="flex items-center gap-2"><span className="text-[var(--color-text-primary)]">5</span> coins per squad</span>
              <span className="flex items-center gap-2"><span className="text-[var(--color-text-primary)]">700</span> FP budget</span>
              <span className="flex items-center gap-2"><span className="text-[var(--color-text-primary)]">2×</span> captain multiplier</span>
            </div>
          </div>

          <div id="preview" className="scroll-mt-28 motion-safe:animate-[fadeUp_700ms_ease-out_120ms_both]">
            <div className="rounded-[28px] border border-white/10 bg-white/[0.03] p-5 shadow-[0_20px_80px_rgba(0,0,0,0.35)] backdrop-blur-md sm:p-7">
              <div className="mb-6 flex items-start justify-between gap-4 border-b border-white/10 pb-5">
                <div>
                  <p className="text-xs font-medium uppercase tracking-[0.18em] text-[var(--color-text-muted)]">Squad preview</p>
                  <h2 className="mt-2 text-2xl font-semibold tracking-tight">Your lineup</h2>
                  <p className="mt-1 text-sm text-[var(--color-text-tertiary)]">A clean view of the game before you enter.</p>
                </div>
                <div className="rounded-2xl border border-white/10 bg-black/20 px-4 py-3 text-right">
                  <p className="text-[11px] uppercase tracking-wider text-[var(--color-text-muted)]">Budget used</p>
                  <p className="mt-1 font-mono text-lg font-semibold">460 <span className="text-[var(--color-text-muted)]">/ 700 FP</span></p>
                </div>
              </div>

              <div className="space-y-3">
                {PREVIEW.map((slot) => (
                  <div
                    key={slot.category}
                    className="group flex items-center justify-between gap-4 rounded-2xl border border-white/[0.08] bg-[var(--color-bg-primary)]/40 px-4 py-4 transition-all duration-300 hover:-translate-y-0.5 hover:border-white/20 hover:bg-white/[0.04]"
                  >
                    <div className="flex min-w-0 items-center gap-4">
                      <span className="w-12 text-xs font-semibold tracking-wide text-[var(--color-text-muted)]">{slot.category}</span>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-medium text-[var(--color-text-primary)]">{slot.name}</span>
                          {slot.captain && (
                            <span className="rounded-full border border-white/15 bg-white/[0.06] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--color-text-primary)]">Captain 2×</span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">{slot.symbol}</p>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      {slot.fp ? (
                        <span className="font-mono text-sm text-[var(--color-text-secondary)]">{slot.fp} FP</span>
                      ) : (
                        <span className="text-xs text-[var(--color-text-muted)]">Needs approved FP</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-6 flex items-center justify-between gap-4 border-t border-white/10 pt-5 text-sm">
                <p className="text-[var(--color-text-muted)]">No fake prices. No fake pools.</p>
                <Link href="/build-squad" className="inline-flex items-center gap-2 font-medium text-[var(--color-text-primary)] transition-all duration-200 hover:gap-3">
                  Open squad builder
                  <svg className="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M17 8l4 4m0 0l-4 4m4-4H3" /></svg>
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section id="how-it-works" className="scroll-mt-24 border-b border-white/10">
        <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 sm:py-24 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--color-text-muted)]">How it works</p>
            <h2 className="mt-4 text-3xl font-semibold tracking-tight sm:text-4xl">Three moves. One game.</h2>
            <p className="mt-4 text-base leading-relaxed text-[var(--color-text-secondary)]">
              A fantasy format designed to be understood in seconds — and played with intent.
            </p>
          </div>

          <div className="mt-14 grid gap-6 lg:grid-cols-3 lg:gap-8">
            {STEPS.map((step, index) => (
              <div key={step.title} className="group relative rounded-[24px] border border-white/10 bg-white/[0.02] p-7 transition-all duration-300 hover:-translate-y-1 hover:border-white/20 hover:bg-white/[0.04]">
                <div className="mb-8 flex items-center justify-between">
                  <span className="font-mono text-sm text-[var(--color-text-muted)]">0{index + 1}</span>
                  <span className="h-px w-12 bg-white/10 transition-all duration-300 group-hover:w-16 group-hover:bg-white/30" aria-hidden="true" />
                </div>
                <h3 className="text-xl font-semibold tracking-tight">{step.title}</h3>
                <p className="mt-3 text-sm leading-relaxed text-[var(--color-text-secondary)]">{step.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="border-b border-white/10">
        <div className="mx-auto grid max-w-7xl gap-10 px-4 py-20 sm:px-6 sm:py-24 lg:grid-cols-[0.9fr_1.1fr] lg:items-center lg:gap-16 lg:px-8">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--color-text-muted)]">The format</p>
            <h2 className="mt-4 text-3xl font-semibold tracking-tight sm:text-4xl">Simple rules. Real strategy.</h2>
            <p className="mt-4 max-w-lg text-base leading-relaxed text-[var(--color-text-secondary)]">
              Every squad is a balance of conviction and constraint. Choose well, stay within budget, and make your captain count.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 backdrop-blur-sm transition-transform duration-300 hover:-translate-y-0.5">
              <p className="text-3xl font-semibold tracking-tight">700</p>
              <p className="mt-1 text-sm font-medium text-[var(--color-text-primary)]">FP budget</p>
              <p className="mt-3 text-sm leading-relaxed text-[var(--color-text-tertiary)]">Build a complete five-coin squad without overspending.</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 backdrop-blur-sm transition-transform duration-300 hover:-translate-y-0.5">
              <p className="text-3xl font-semibold tracking-tight">2×</p>
              <p className="mt-1 text-sm font-medium text-[var(--color-text-primary)]">Captain boost</p>
              <p className="mt-3 text-sm leading-relaxed text-[var(--color-text-tertiary)]">Your captain&apos;s score is doubled for the competition.</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-6 backdrop-blur-sm transition-transform duration-300 hover:-translate-y-0.5">
              <p className="text-3xl font-semibold tracking-tight">Live</p>
              <p className="mt-1 text-sm font-medium text-[var(--color-text-primary)]">Market scoring</p>
              <p className="mt-3 text-sm leading-relaxed text-[var(--color-text-tertiary)]">Rankings follow real-world price performance when contests run.</p>
            </div>
          </div>
        </div>
      </section>

      <section className="border-b border-white/10">
        <div className="mx-auto max-w-7xl px-4 py-20 sm:px-6 sm:py-24 lg:px-8">
          <div className="flex flex-col items-start justify-between gap-8 rounded-[28px] border border-white/10 bg-[linear-gradient(180deg,rgba(255,255,255,0.05),rgba(255,255,255,0.02))] p-8 sm:p-10 lg:flex-row lg:items-center lg:p-12">
            <div className="max-w-xl">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--color-text-muted)]">Ready when you are</p>
              <h2 className="mt-4 text-3xl font-semibold tracking-tight sm:text-4xl">Your next squad starts here.</h2>
              <p className="mt-4 text-base leading-relaxed text-[var(--color-text-secondary)]">
                Create an account, build your lineup, and be ready for the next competition.
              </p>
            </div>
            <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
              <Link href="/signup" className="btn-primary btn-lg justify-center sm:min-w-[170px]">Create account</Link>
              <Link href="/competitions" className="btn-outline btn-lg justify-center sm:min-w-[170px]">View competitions</Link>
            </div>
          </div>
        </div>
      </section>

      <footer className="px-4 py-10 sm:px-6 lg:px-8">
        <div className="mx-auto flex max-w-7xl flex-col gap-6 border-t border-white/10 pt-8 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-3 text-sm text-[var(--color-text-secondary)]">
            <span className="font-medium text-[var(--color-text-primary)]">Crypto Fantasy League</span>
            <span className="text-[var(--color-text-muted)]">·</span>
            <span className="text-[var(--color-text-muted)]">Testnet only</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-[var(--color-text-muted)]">
            <Link href="/terms" className="transition-colors hover:text-[var(--color-text-primary)]">Terms</Link>
            <Link href="/privacy" className="transition-colors hover:text-[var(--color-text-primary)]">Privacy</Link>
            <Link href="/disclaimer" className="transition-colors hover:text-[var(--color-text-primary)]">Disclaimer</Link>
          </div>
        </div>
      </footer>
    </main>
  );
}
