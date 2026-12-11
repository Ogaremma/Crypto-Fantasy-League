import Link from 'next/link';
import { AppHeader } from '@/components/app-header';
import { BackButton } from '@/components/back-button';

const FAQ = [
  {
    q: 'How do I build a team?',
    a: 'Every team is exactly five coins: one from each tier. Tier 1 is market-cap ranks 1–10, Tier 2 is 11–20, Tier 3 is 21–40, Tier 4 is 41–70 and Tier 5 is 71–100. Ranks count only eligible coins, so stablecoins and wrapped duplicates are left out. The same rules apply to every competition, from 6-hour challenges to weekly leagues.',
  },
  {
    q: 'How does the 500-point budget work?',
    a: 'Every player gets the same 500 points for every team. Each coin has a salary based on its tier and its position within the tier: Tier 1 coins cost 115–125, Tier 2 cost 105–115, Tier 3 cost 95–105, Tier 4 cost 85–95 and Tier 5 cost 75–85. Picking the top coin in every tier costs more than 500, so you have to decide where to spend.',
  },
  {
    q: 'How does the 2x captain work?',
    a: 'All five coins in your team score. Choose one of them as captain and its points count double.',
  },
  {
    q: 'What is the difference between FP, Performance Points, and USDC?',
    a: 'The 500-point salary budget is only for building teams. Performance Points track your competition scoring results. USDC is the payment/prize currency on Base Sepolia (currently disabled while free competitions run). All three are tracked in separate ledgers and never mixed.',
  },
  {
    q: 'When do competition squads lock?',
    a: 'When you join a competition, an immutable snapshot of your team (coins, their tiers and salaries, and your captain) is locked for that competition. If rankings change later, your entry is not affected. Opponent selections remain hidden until competition lock (blind draft).',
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
                Pick one coin from each tier within the 500-point budget and join an open competition.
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
