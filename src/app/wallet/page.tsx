import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getSupabaseServerClient } from '@backend/supabase/server';
import { isSupabaseConfigured } from '@/lib/config';
import { loadPointsWalletForCurrentUser } from '@backend/wallet/data';
import { ThemeToggleCompact } from '@/components/theme-toggle';
import { AccountNav } from '@/components/account-nav';
import { cn } from '@/lib/utils';

export const dynamic = 'force-dynamic';

function fmt(n: number): string {
  const sign = n > 0 ? '+' : '';
  return `${sign}${n.toFixed(2)}`;
}

export default async function WalletPage() {
  if (!isSupabaseConfigured()) return <div className="min-h-screen bg-[var(--color-bg-primary)] p-8 text-[var(--color-negative)]">Supabase is not configured.</div>;
  const supabase = await getSupabaseServerClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login?next=/wallet');
  const wallet = await loadPointsWalletForCurrentUser();

  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <header className="sticky top-0 z-50 glass border-b border-[var(--color-border)]">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex h-16 items-center justify-between">
            <Link href="/" className="flex items-center gap-3"><span className="font-bold text-xl tracking-tight">Crypto Fantasy League</span></Link>
            <div className="flex items-center gap-3"><ThemeToggleCompact /><AccountNav /></div>
          </div>
        </div>
      </header>
      <main className="pt-8 pb-16">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
          <div className="mb-6">
            <h1 className="text-3xl font-bold tracking-tight text-[var(--color-text-primary)]">Performance Points Wallet</h1>
            <p className="text-[var(--color-text-secondary)] text-sm mt-1">Performance Points are competition results. They are not USDC and not the 700 FP squad budget.</p>
          </div>

          {wallet.error && <div className="card-glass p-4 mb-6 border-[var(--color-negative)] text-[var(--color-negative)] text-sm">{wallet.error}</div>}

          <div className="grid sm:grid-cols-3 gap-4 mb-8">
            <div className="card-glass p-5"><div className="text-xs text-[var(--color-text-tertiary)] uppercase tracking-wide mb-2">Current Balance</div><div className={cn('text-3xl font-bold font-mono', wallet.balance >= 0 ? 'text-[var(--color-text-primary)]' : 'text-[var(--color-negative)]')}>{fmt(wallet.balance)}</div></div>
            <div className="card-glass p-5"><div className="text-xs text-[var(--color-text-tertiary)] uppercase tracking-wide mb-2">Earned</div><div className="text-3xl font-bold font-mono text-[var(--color-positive)]">{fmt(wallet.earned)}</div></div>
            <div className="card-glass p-5"><div className="text-xs text-[var(--color-text-tertiary)] uppercase tracking-wide mb-2">Lost / Debits</div><div className="text-3xl font-bold font-mono text-[var(--color-negative)]">{fmt(wallet.lost)}</div></div>
          </div>

          <div className="card-glass overflow-hidden">
            <div className="px-5 py-4 border-b border-[var(--color-border)]"><h2 className="text-lg font-semibold text-[var(--color-text-primary)]">Transaction History</h2><p className="text-xs text-[var(--color-text-muted)] mt-1">Append-only ledger entries. Corrections use reversal/adjustment entries.</p></div>
            {wallet.entries.length === 0 ? (
              <div className="p-8 text-center text-[var(--color-text-secondary)] text-sm">No points transactions yet. Finalized, scored competitions will appear here.</div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead><tr className="border-b border-[var(--color-border)] bg-[var(--color-bg-secondary)]">
                    <th className="px-4 py-3 text-left text-xs font-semibold text-[var(--color-text-tertiary)] uppercase">When</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-[var(--color-text-tertiary)] uppercase">Reason</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-[var(--color-text-tertiary)] uppercase">Competition</th>
                    <th className="px-4 py-3 text-right text-xs font-semibold text-[var(--color-text-tertiary)] uppercase">Delta</th>
                    <th className="px-4 py-3 text-right text-xs font-semibold text-[var(--color-text-tertiary)] uppercase">Balance After</th>
                  </tr></thead>
                  <tbody className="divide-y divide-[var(--color-border)]">
                    {wallet.entries.map((e) => (
                      <tr key={e.id}>
                        <td className="px-4 py-3 text-sm text-[var(--color-text-secondary)]">{new Date(e.createdAt).toLocaleString()}</td>
                        <td className="px-4 py-3 text-sm text-[var(--color-text-primary)]">{e.reason}</td>
                        <td className="px-4 py-3 text-xs font-mono text-[var(--color-text-tertiary)]">{e.competitionId ?? '—'}</td>
                        <td className={cn('px-4 py-3 text-right font-mono text-sm', e.delta >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]')}>{fmt(e.delta)}</td>
                        <td className="px-4 py-3 text-right font-mono text-sm text-[var(--color-text-primary)]">{fmt(e.balanceAfter)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <p className="text-xs text-[var(--color-text-muted)] mt-6">Negative balances are allowed by this ledger model (losses can exceed prior gains). No real-money transfers occur.</p>
        </div>
      </main>
    </div>
  );
}
