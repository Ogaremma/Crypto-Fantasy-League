import Link from 'next/link';
import { AppHeader } from '@/components/app-header';
import { BackButton } from '@/components/back-button';

const FAQ = [
  {
    q: 'How do I build a team?',
    a: 'Every team is exactly five coins: one from each tier. Tier 1 is market-cap ranks 1–10, Tier 2 is 11–20, Tier 3 is 21–40, Tier 4 is 41–70 and Tier 5 is 71–100. Ranks count only eligible coins, so stablecoins and wrapped duplicates are excluded. The same rules apply to every competition length.',
  },
  {
    q: 'How does the 500-point budget work?',
    a: 'Every player gets the same fixed 500 points for every team. Each coin has a salary based on its tier and its position within the tier: Tier 1 costs 115–125, Tier 2 costs 105–115, Tier 3 costs 95–105, Tier 4 costs 85–95 and Tier 5 costs 75–85. Picking the top coin in every tier costs 525 (cheapest valid team costs 475), so you have to decide where to spend.',
  },
  {
    q: 'How does the 2x captain work?',
    a: 'All five coins in your team score (there are no substitutes). Choose one of them as captain and its points count double.',
  },
  {
    q: 'What is the difference between the team budget, Performance Points, and USDC?',
    a: 'The 500-point salary budget is only for building teams and is not stored in a wallet. Performance Points track your competition scoring results. USDC is the settlement and prize currency on Base Sepolia (excluded from selectable fantasy coins). All systems are strictly separated and never mixed.',
  },
  {
    q: 'When do competition teams lock?',
    a: 'When you join a competition, an immutable snapshot of your team (all five coins, their tiers and salaries, and your 2x captain) is locked for that competition. If market rankings change later, your entered team is not affected. Opponent selections remain hidden until competition lock (blind draft).',
  },
  {
    q: 'What is the platform fee and cancellation refund policy?',
    a: 'Depositing USDC has 0% fee and there is no extra surcharge on top of a competition entry. The platform fee is 5% of total gross competition funding (participant entry contributions + admin prize-pool contributions, including admin-funded free-to-play competitions), leaving 95% for prizes. On cancellation, participants and admins receive 100% of their respective gross contributions back with 0% platform fee retained.',
  },
  {
    q: 'Are paid competitions or withdrawals enabled?',
    a: 'Free-entry competitions are active on Base Sepolia staging. Paid Base Sepolia USDC entries remain disabled until verified payment execution is approved, and custodial withdrawals remain fail-closed until isolated KMS/HSM/MPC signing infrastructure is provisioned.',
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
              Five-tier team selection rules, scoring, platform fee transparency, and account safety.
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
                Pick one coin from each of the five tiers within the 500-point budget and join an open competition.
              </p>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <Link href="/build-squad" className="btn-primary btn-sm">
                Build Team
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
