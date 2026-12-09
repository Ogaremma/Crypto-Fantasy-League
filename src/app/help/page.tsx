import Link from 'next/link';
import { AppHeader } from '@/components/app-header';
import { BackButton } from '@/components/back-button';

const FAQ = [
  {
    q: 'How does the 700 FP squad budget work?',
    a: 'Every new account receives an initial 700 Fantasy Points (FP) budget once. Each eligible cryptocurrency has a deterministic market-cap salary (10–250 FP, with Bitcoin calibrated around 200–250 FP). You can draft up to 20 assets within your available FP budget.',
  },
  {
    q: 'How do starters, substitutes, and the 2x captain work?',
    a: 'Only starting characters score points during a competition; substitutes act as reserves (0 points). Your captain must be a starting character and receives a 2x performance multiplier.',
  },
  {
    q: 'What is the difference between FP, Performance Points, and USDC?',
    a: 'FP is your squad-building budget. Performance Points track your competition scoring results. USDC is the payment/prize currency on Base Sepolia (currently disabled while free competitions run). All three are tracked in separate ledgers and never mixed.',
  },
  {
    q: 'When do competition squads lock?',
    a: 'When you join a competition, an immutable snapshot of your squad (characters, salaries, captain, and starter/substitute roles) is locked for that competition. Opponent selections remain hidden until competition lock (blind draft).',
  },
  {
    q: 'Are paid competitions or withdrawals enabled?',
    a: 'Not yet. Free-entry weekly competitions are active first. Base Sepolia custodial USDC deposits, paid entries, and withdrawals remain disabled until smart contract review and isolated KMS signing infrastructure are approved.',
  },
];

export default function HelpPage() {
  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <AppHeader />
      <main className="py-6 sm:pt-8 sm:pb-16">
        <div className="mx-auto max-w-4xl space-y-6 px-4 sm:px-6 lg:px-8">
          <BackButton fallbackHref="/dashboard" label="Back" />

          <div>
            <h1 className="page-title">Help &amp; Game Rules</h1>
            <p className="page-subtitle">
              How Crypto Fantasy League works, how scoring and budgets are separated, and how to get support.
            </p>
          </div>

          <section className="space-y-4">
            {FAQ.map((item) => (
              <article key={item.q} className="card-glass p-5">
                <h2 className="text-base font-semibold text-[var(--color-text-primary)]">{item.q}</h2>
                <p className="mt-2 text-sm leading-relaxed text-[var(--color-text-secondary)]">{item.a}</p>
              </article>
            ))}
          </section>

          <section className="card-glass flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-sm font-semibold text-[var(--color-text-primary)]">Ready to build your lineup?</h2>
              <p className="mt-1 text-xs text-[var(--color-text-secondary)]">
                Draft eligible assets within your 700 FP budget and join an open competition.
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <Link href="/build-squad" className="btn-primary btn-sm">
                Build Squad
              </Link>
              <Link href="/competitions" className="btn-outline btn-sm">
                Competitions
              </Link>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
