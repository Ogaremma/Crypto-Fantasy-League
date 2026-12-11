import Link from 'next/link';
import { AppHeader } from '@/components/app-header';
import { MarketPulse } from '@/components/market-pulse';

const STEPS = [
  {
    title: 'Build Your Squad',
    description: 'Pick five coins, one from each of five market-cap tiers, within a 500-point budget. Every choice has to earn its place.',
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
  { slot: 'Tier 1', name: 'Ethereum', symbol: 'ETH', fp: 124, captain: true },
  { slot: 'Tier 2', name: 'Chainlink', symbol: 'LINK', fp: 110, captain: false },
  { slot: 'Tier 3', name: 'Uniswap', symbol: 'UNI', fp: 100, captain: false },
  { slot: 'Tier 4', name: 'Arbitrum', symbol: 'ARB', fp: 90, captain: false },
  { slot: 'Tier 5', name: 'Open slot', symbol: 'Ranks 71–100', fp: null, captain: false },
] as const;

export default function HomePage() {
  return (
    <main className="min-h-screen bg-[var(--color-bg-primary)] text-[var(--color-text-primary)]">
      <AppHeader variant="landing" />
      <MarketPulse compact />

      <section className="relative overflow-hidden border-b border-white/10">
        <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(255,255,255,0.06),transparent_55%)]" aria-hidden="true" />
        <div className="mx-auto grid max-w-7xl gap-10 px-4 py-12 sm:gap-14 sm:px-6 sm:py-20 lg:grid-cols-[1.02fr_0.98fr] lg:items-end lg:gap-16 lg:px-8 lg:py-24">
          <div className="max-w-2xl min-w-0 motion-safe:animate-[fadeUp_700ms_ease-out_both]">
            <p className="mb-5 inline-flex max-w-full items-center gap-2 rounded-full border border-white/10 bg-white/[0.03] px-3.5 py-1.5 text-[11px] font-medium leading-snug tracking-wide text-[var(--color-text-secondary)] sm:mb-6 sm:px-4 sm:text-xs">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400/80" aria-hidden="true" />
              <span>Fantasy crypto, built for real market moments</span>
            </p>
            <h1 className="text-[2.125rem] font-semibold leading-[1.08] tracking-tight sm:text-5xl sm:leading-[1.05] lg:text-7xl">
              Build a squad.
              <span className="mt-1.5 block text-[var(--color-text-secondary)] sm:mt-2">Play the market.</span>
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-[var(--color-text-secondary)] sm:mt-7 sm:text-lg">
              Pick five cryptocurrencies, name your captain, and compete in fantasy contests scored by real-world price performance.
            </p>
            <div className="mt-8 flex flex-col gap-3 sm:mt-10 sm:flex-row sm:flex-wrap sm:items-center sm:gap-4">
              <Link href="/signup" className="btn-primary btn-lg w-full justify-center shadow-[0_0_0_1px_rgba(255,255,255,0.06)] transition-all duration-300 hover:-translate-y-0.5 hover:shadow-[0_10px_30px_rgba(0,0,0,0.25)] active:translate-y-0 sm:w-auto sm:min-w-[160px]">
                Sign Up Free
              </Link>
              <Link href="/login" className="btn-outline btn-lg w-full justify-center transition-all duration-300 hover:-translate-y-0.5 hover:bg-white/[0.04] active:translate-y-0 sm:w-auto sm:min-w-[140px]">
                Log In
              </Link>
            </div>
            <div className="mt-8 flex flex-wrap gap-x-6 gap-y-2.5 text-sm text-[var(--color-text-muted)] sm:mt-12 sm:gap-x-8 sm:gap-y-3">
              <span className="flex items-center gap-2"><span className="font-medium text-[var(--color-text-primary)]">700</span> FP starting budget</span>
              <span className="flex items-center gap-2"><span className="font-medium text-[var(--color-text-primary)]">2×</span> captain multiplier</span>
              <span className="flex items-center gap-2"><span className="font-medium text-[var(--color-text-primary)]">Weekly</span> blind-draft contests</span>
            </div>
          </div>

          <div id="preview" className="min-w-0 scroll-mt-24 motion-safe:animate-[fadeUp_700ms_ease-out_120ms_both] sm:scroll-mt-28">
            <div className="rounded-[24px] border border-white/10 bg-white/[0.03] p-4 shadow-[0_20px_80px_rgba(0,0,0,0.35)] backdrop-blur-md sm:rounded-[28px] sm:p-7">
              <div className="mb-5 flex flex-col gap-4 border-b border-white/10 pb-5 sm:mb-6 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0">
                  <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-[var(--color-text-muted)] sm:text-xs">Illustrative product preview</p>
                  <h2 className="mt-1.5 text-xl font-semibold tracking-tight sm:mt-2 sm:text-2xl">Sample 500-point team</h2>
                  <p className="mt-1 text-sm leading-relaxed text-[var(--color-text-tertiary)]">Example team: one coin per tier, with tier salaries and a captain boost.</p>
                </div>
                <div className="self-start rounded-2xl border border-white/10 bg-black/20 px-4 py-2.5 sm:px-4 sm:py-3 sm:text-right">
                  <p className="text-[11px] uppercase tracking-wider text-[var(--color-text-muted)]">Budget used</p>
                  <p className="mt-1 font-mono text-base font-semibold sm:text-lg">424 <span className="text-[var(--color-text-muted)]">/ 500</span></p>
                </div>
              </div>

              <div className="space-y-2.5 sm:space-y-3">
                {PREVIEW.map((slot) => (
                  <div
                    key={slot.slot}
                    className="group flex items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[var(--color-bg-primary)]/40 px-3.5 py-3.5 transition-all duration-300 hover:-translate-y-0.5 hover:border-white/20 hover:bg-white/[0.04] sm:gap-4 sm:px-4 sm:py-4"
                  >
                    <div className="flex min-w-0 items-center gap-3 sm:gap-4">
                      <span className="w-11 shrink-0 text-[11px] font-semibold tracking-wide text-[var(--color-text-muted)] sm:w-12 sm:text-xs">{slot.slot}</span>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                          <span className="truncate text-sm font-medium text-[var(--color-text-primary)]">{slot.name}</span>
                          {slot.captain && (
                            <span className="shrink-0 whitespace-nowrap rounded-full border border-white/15 bg-white/[0.06] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--color-text-primary)]">Captain 2×</span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">{slot.symbol}</p>
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      {slot.fp ? (
                        <span className="font-mono text-xs text-[var(--color-text-secondary)] sm:text-sm">{slot.fp}</span>
                      ) : (
                        <span className="text-[11px] text-[var(--color-text-muted)] sm:text-xs">76 left to spend</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-5 flex flex-col gap-3 border-t border-white/10 pt-5 text-sm sm:mt-6 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <p className="text-[var(--color-text-muted)]">No fake prices. No fake pools.</p>
                <Link href="/build-squad" className="inline-flex items-center gap-2 font-medium text-[var(--color-text-primary)] transition-all duration-200 hover:gap-3">
                  Open squad builder
                  <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M17 8l4 4m0 0l-4 4m4-4H3" /></svg>
                </Link>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section id="how-it-works" className="scroll-mt-20 border-b border-white/10 sm:scroll-mt-24">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-24 lg:px-8">
          <div className="max-w-2xl">
            <p className="section-label">How it works</p>
            <h2 className="mt-3 text-2xl font-semibold leading-tight tracking-tight sm:mt-4 sm:text-4xl">Three moves. One game.</h2>
            <p className="mt-3 text-sm leading-relaxed text-[var(--color-text-secondary)] sm:mt-4 sm:text-base">
              A fantasy format designed to be understood in seconds — and played with intent.
            </p>
          </div>

          <div className="mt-10 grid gap-4 sm:mt-14 sm:gap-6 lg:grid-cols-3 lg:gap-8">
            {STEPS.map((step, index) => (
              <div key={step.title} className="group relative rounded-[22px] border border-white/10 bg-white/[0.02] p-5 transition-all duration-300 hover:-translate-y-1 hover:border-white/20 hover:bg-white/[0.04] sm:rounded-[24px] sm:p-7">
                <div className="mb-5 flex items-center justify-between sm:mb-8">
                  <span className="font-mono text-sm text-[var(--color-text-muted)]">0{index + 1}</span>
                  <span className="h-px w-12 bg-white/10 transition-all duration-300 group-hover:w-16 group-hover:bg-white/30" aria-hidden="true" />
                </div>
                <h3 className="text-lg font-semibold tracking-tight sm:text-xl">{step.title}</h3>
                <p className="mt-2.5 text-sm leading-relaxed text-[var(--color-text-secondary)] sm:mt-3">{step.description}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="border-b border-white/10">
        <div className="mx-auto grid max-w-7xl gap-8 px-4 py-14 sm:gap-10 sm:px-6 sm:py-24 lg:grid-cols-[0.9fr_1.1fr] lg:items-center lg:gap-16 lg:px-8">
          <div>
            <p className="section-label">The format</p>
            <h2 className="mt-3 text-2xl font-semibold leading-tight tracking-tight sm:mt-4 sm:text-4xl">Simple rules. Real strategy.</h2>
            <p className="mt-3 max-w-lg text-sm leading-relaxed text-[var(--color-text-secondary)] sm:mt-4 sm:text-base">
              Every squad is a balance of conviction and constraint. Choose well, stay within budget, and make your captain count.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 backdrop-blur-sm transition-transform duration-300 hover:-translate-y-0.5 sm:p-6">
              <p className="text-2xl font-semibold tracking-tight sm:text-3xl">700</p>
              <p className="mt-1 text-sm font-medium text-[var(--color-text-primary)]">FP budget</p>
              <p className="mt-2.5 text-sm leading-relaxed text-[var(--color-text-tertiary)] sm:mt-3">Build a complete five-coin squad without overspending.</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 backdrop-blur-sm transition-transform duration-300 hover:-translate-y-0.5 sm:p-6">
              <p className="text-2xl font-semibold tracking-tight sm:text-3xl">2×</p>
              <p className="mt-1 text-sm font-medium text-[var(--color-text-primary)]">Captain boost</p>
              <p className="mt-2.5 text-sm leading-relaxed text-[var(--color-text-tertiary)] sm:mt-3">Your captain&apos;s score is doubled for the competition.</p>
            </div>
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-5 backdrop-blur-sm transition-transform duration-300 hover:-translate-y-0.5 sm:p-6">
              <p className="text-2xl font-semibold tracking-tight sm:text-3xl">Live</p>
              <p className="mt-1 text-sm font-medium text-[var(--color-text-primary)]">Market scoring</p>
              <p className="mt-2.5 text-sm leading-relaxed text-[var(--color-text-tertiary)] sm:mt-3">Rankings follow real-world price performance when contests run.</p>
            </div>
          </div>
        </div>
      </section>

      <section className="border-b border-white/10">
        <div className="mx-auto max-w-7xl px-4 py-14 sm:px-6 sm:py-24 lg:px-8">
          <div className="flex flex-col items-start justify-between gap-6 rounded-[24px] border border-white/10 bg-[linear-gradient(180deg,rgba(255,255,255,0.05),rgba(255,255,255,0.02))] p-6 sm:gap-8 sm:rounded-[28px] sm:p-10 lg:flex-row lg:items-center lg:p-12">
            <div className="max-w-xl">
              <p className="section-label">Ready when you are</p>
              <h2 className="mt-3 text-2xl font-semibold leading-tight tracking-tight sm:mt-4 sm:text-4xl">Your next squad starts here.</h2>
              <p className="mt-3 text-sm leading-relaxed text-[var(--color-text-secondary)] sm:mt-4 sm:text-base">
                Create an account, build your lineup, and be ready for the next competition.
              </p>
            </div>
            <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
              <Link href="/signup" className="btn-primary btn-lg w-full justify-center sm:w-auto sm:min-w-[170px]">Create account</Link>
              <Link href="/competitions" className="btn-outline btn-lg w-full justify-center sm:w-auto sm:min-w-[170px]">View competitions</Link>
            </div>
          </div>
        </div>
      </section>

      <footer className="px-4 py-8 sm:px-6 sm:py-10 lg:px-8">
        <div className="mx-auto flex max-w-7xl flex-col gap-5 border-t border-white/10 pt-7 md:flex-row md:items-center md:justify-between md:pt-8">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-[var(--color-text-secondary)]">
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
