import { redirect } from 'next/navigation';
import { getSupabaseServerClient } from '@backend/supabase/server';
import { isSupabaseConfigured } from '@/lib/config';
import { loadPointsWalletForCurrentUser } from '@backend/wallet/data';
import { AppHeader } from '@/components/app-header';
import { cn } from '@/lib/utils';

export const dynamic = 'force-dynamic';

function fmt(n: number): string {
  const sign = n > 0 ? '+' : '';
  return `${sign}${n.toFixed(2)}`;
}

export default async function WalletPage() {
  if (!isSupabaseConfigured()) return <div className="min-h-screen bg-[var(--color-bg-primary)] p-4 text-[var(--color-negative)] sm:p-8">Supabase is not configured.</div>;
  const supabase = await getSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login?next=/wallet');
  const wallet = await loadPointsWalletForCurrentUser();

  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <AppHeader active="wallet" />
      <main className="py-6 sm:pt-8 sm:pb-16">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
          <div className="mb-6">
            <h1 className="page-title">Performance Points Wallet</h1>
            <p className="page-subtitle">Performance Points are competition results. They are not USDC and not the 700 FP squad budget.</p>
          </div>

          {wallet.error && <div className="card-glass mb-6 border-[var(--color-negative)] p-4 text-sm text-[var(--color-negative)]">{wallet.error}</div>}

          <div className="mb-6 grid gap-3 sm:mb-8 sm:grid-cols-3 sm:gap-4">
            <div className="card-glass p-4 sm:p-5"><div className="mb-1.5 text-xs uppercase tracking-wide text-[var(--color-text-tertiary)] sm:mb-2">Current Balance</div><div className={cn('font-mono text-2xl font-bold tabular-nums sm:text-3xl', wallet.balance >= 0 ? 'text-[var(--color-text-primary)]' : 'text-[var(--color-negative)]')}>{fmt(wallet.balance)}</div></div>
            <div className="card-glass p-4 sm:p-5"><div className="mb-1.5 text-xs uppercase tracking-wide text-[var(--color-text-tertiary)] sm:mb-2">Earned</div><div className="font-mono text-2xl font-bold tabular-nums text-[var(--color-positive)] sm:text-3xl">{fmt(wallet.earned)}</div></div>
            <div className="card-glass p-4 sm:p-5"><div className="mb-1.5 text-xs uppercase tracking-wide text-[var(--color-text-tertiary)] sm:mb-2">Lost / Debits</div><div className="font-mono text-2xl font-bold tabular-nums text-[var(--color-negative)] sm:text-3xl">{fmt(wallet.lost)}</div></div>
          </div>

          <div className="card-glass overflow-hidden">
            <div className="border-b border-[var(--color-border)] px-4 py-4 sm:px-5"><h2 className="section-title">Transaction History</h2><p className="mt-1 text-xs leading-relaxed text-[var(--color-text-muted)]">Append-only ledger entries. Corrections use reversal/adjustment entries.</p></div>
            {wallet.entries.length === 0 ? (
              <div className="p-6 text-center text-sm leading-relaxed text-[var(--color-text-secondary)] sm:p-8">No points transactions yet. Finalized, scored competitions will appear here.</div>
            ) : (
              <>
                {/* Mobile card list */}
                <div className="divide-y divide-[var(--color-border)] md:hidden">
                  {wallet.entries.map((e) => (
                    <div key={e.id} className="space-y-2 p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="break-words text-sm font-medium text-[var(--color-text-primary)]">{e.reason}</div>
                          <div className="mt-0.5 text-xs text-[var(--color-text-secondary)]">{new Date(e.createdAt).toLocaleString()}</div>
                        </div>
                        <div className={cn('shrink-0 font-mono text-sm font-semibold tabular-nums', e.delta >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]')}>
                          {fmt(e.delta)}
                        </div>
                      </div>
                      <div className="flex items-center justify-between gap-3 text-xs text-[var(--color-text-tertiary)]">
                        <span className="min-w-0 truncate font-mono">{e.competitionId ?? '—'}</span>
                        <span className="shrink-0 font-mono text-[var(--color-text-secondary)]">Bal {fmt(e.balanceAfter)}</span>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop table */}
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full">
                    <thead><tr className="border-b border-[var(--color-border)] bg-[var(--color-bg-secondary)]">
                      <th className="px-4 py-3 text-left text-xs font-semibold uppercase text-[var(--color-text-tertiary)]">When</th>
                      <th className="px-4 py-3 text-left text-xs font-semibold uppercase text-[var(--color-text-tertiary)]">Reason</th>
                      <th className="px-4 py-3 text-left text-xs font-semibold uppercase text-[var(--color-text-tertiary)]">Competition</th>
                      <th className="px-4 py-3 text-right text-xs font-semibold uppercase text-[var(--color-text-tertiary)]">Delta</th>
                      <th className="px-4 py-3 text-right text-xs font-semibold uppercase text-[var(--color-text-tertiary)]">Balance After</th>
                    </tr></thead>
                    <tbody className="divide-y divide-[var(--color-border)]">
                      {wallet.entries.map((e) => (
                        <tr key={e.id}>
                          <td className="px-4 py-3 text-sm text-[var(--color-text-secondary)]">{new Date(e.createdAt).toLocaleString()}</td>
                          <td className="px-4 py-3 text-sm text-[var(--color-text-primary)]">{e.reason}</td>
                          <td className="px-4 py-3 font-mono text-xs text-[var(--color-text-tertiary)]">{e.competitionId ?? '—'}</td>
                          <td className={cn('px-4 py-3 text-right font-mono text-sm', e.delta >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]')}>{fmt(e.delta)}</td>
                          <td className="px-4 py-3 text-right font-mono text-sm text-[var(--color-text-primary)]">{fmt(e.balanceAfter)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>

          <p className="mt-6 text-xs leading-relaxed text-[var(--color-text-muted)]">Negative balances are allowed by this ledger model (losses can exceed prior gains). No real-money transfers occur.</p>
        </div>
      </main>
    </div>
  );
}
