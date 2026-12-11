import { redirect } from 'next/navigation';
import { getSupabaseServerClient } from '@backend/supabase/server';
import { isSupabaseConfigured } from '@/lib/config';
import { loadPointsWalletForCurrentUser, type PointsWalletSnapshot } from '@backend/wallet/data';
import { loadFpWalletForCurrentUser, type FpWalletLedgerRow } from '@backend/fp-wallet/service';
import { loadCustodialUsdcWalletForCurrentUser } from '@backend/custodial-usdc/service';
import { formatUSDC } from '@/lib/formatters';
import { BASE_SEPOLIA_USDC_ADDRESS } from '@/lib/custodial-usdc';
import { AppHeader } from '@/components/app-header';
import { BackButton } from '@/components/back-button';
import { cn } from '@/lib/utils';

export const dynamic = 'force-dynamic';

function fmtPts(n: number): string {
  const sign = n > 0 ? '+' : '';
  return `${sign}${n.toFixed(2)}`;
}

function fmtFpDelta(n: number): string {
  return `${n > 0 ? '+' : ''}${n} FP`;
}

export default async function WalletPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="min-h-screen bg-[var(--color-bg-primary)] p-4 text-[var(--color-negative)] sm:p-8">
        Supabase is not configured.
      </div>
    );
  }

  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login?next=/wallet');

  const [fpWallet, pointsWallet, custodialUsdc] = await Promise.all([
    loadFpWalletForCurrentUser(),
    loadPointsWalletForCurrentUser(),
    loadCustodialUsdcWalletForCurrentUser(),
  ]);

  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <AppHeader active="wallet" />
      <main className="py-6 sm:pt-8 sm:pb-16">
        <div className="mx-auto max-w-5xl space-y-8 px-4 sm:px-6 lg:px-8">
          <div>
            <div className="mb-2">
              <BackButton fallbackHref="/dashboard" label="Back to Dashboard" />
            </div>
            <h1 className="page-title">Wallets &amp; Ledgers</h1>
            <p className="page-subtitle">
              Fantasy Points (FP), Performance Points, and USDC are tracked separately and never mixed.
            </p>
          </div>

          {/* 1. Fantasy Points (FP) Wallet */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="section-title">Fantasy Points (FP) Budget</h2>
              <span className="text-xs text-[var(--color-text-muted)]">
                Legacy FP balance · Teams now use a fixed 500-point budget · Not USDC
              </span>
            </div>

            {fpWallet.error ? (
              <div className="card-glass border-[var(--color-negative)] p-4 text-sm text-[var(--color-negative)]">
                {fpWallet.error}
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-2 sm:gap-4">
              <div className="card-glass p-4 sm:p-5">
                <div className="mb-1.5 text-xs uppercase tracking-wide text-[var(--color-text-tertiary)]">
                  Available FP Balance
                </div>
                <div className="font-mono text-2xl font-bold tabular-nums text-[var(--color-text-primary)] sm:text-3xl">
                  {fpWallet.balance} FP
                </div>
              </div>
              <div className="card-glass p-4 sm:p-5">
                <div className="mb-1.5 text-xs uppercase tracking-wide text-[var(--color-text-tertiary)]">
                  FP Ledger Entries
                </div>
                <div className="font-mono text-2xl font-bold tabular-nums text-[var(--color-text-primary)] sm:text-3xl">
                  {fpWallet.entries.length}
                </div>
              </div>
            </div>

            <div className="card-glass overflow-hidden">
              <div className="border-b border-[var(--color-border)] px-4 py-4 sm:px-5">
                <h3 className="text-sm font-semibold text-[var(--color-text-primary)]">FP Ledger History</h3>
                <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                  Append-only FP ledger recording starting grant, earnings, losses, awards, spending, and refunds.
                </p>
              </div>
              {fpWallet.entries.length === 0 ? (
                <div className="p-6 text-center text-sm text-[var(--color-text-secondary)]">
                  No FP ledger entries recorded yet.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[540px] text-sm">
                    <thead>
                      <tr className="border-b border-[var(--color-border)] bg-[var(--color-bg-secondary)]">
                        <th className="px-4 py-3 text-left text-xs font-semibold uppercase text-[var(--color-text-tertiary)]">
                          When
                        </th>
                        <th className="px-4 py-3 text-left text-xs font-semibold uppercase text-[var(--color-text-tertiary)]">
                          Type
                        </th>
                        <th className="px-4 py-3 text-left text-xs font-semibold uppercase text-[var(--color-text-tertiary)]">
                          Reason
                        </th>
                        <th className="px-4 py-3 text-right text-xs font-semibold uppercase text-[var(--color-text-tertiary)]">
                          Delta
                        </th>
                        <th className="px-4 py-3 text-right text-xs font-semibold uppercase text-[var(--color-text-tertiary)]">
                          Balance After
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-border)]">
                      {fpWallet.entries.map((entry: FpWalletLedgerRow) => (
                        <tr key={entry.id}>
                          <td className="px-4 py-3 text-xs text-[var(--color-text-secondary)]">
                            {new Date(entry.createdAt).toLocaleString()}
                          </td>
                          <td className="px-4 py-3 text-xs capitalize text-[var(--color-text-secondary)]">
                            {entry.entryType.replaceAll('_', ' ')}
                          </td>
                          <td className="px-4 py-3 text-sm text-[var(--color-text-primary)]">
                            {entry.reason}
                          </td>
                          <td
                            className={cn(
                              'px-4 py-3 text-right font-mono text-sm',
                              entry.delta >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]'
                            )}
                          >
                            {fmtFpDelta(entry.delta)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-sm text-[var(--color-text-primary)]">
                            {entry.balanceAfter} FP
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>

          {/* 2. Custodial Inbuilt USDC Wallet (Base Sepolia ONLY — Signing Disabled Until KMS Ready) */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="section-title">Custodial USDC Account (Base Sepolia)</h2>
              <span className="text-xs text-[var(--color-text-muted)]">
                Chain ID 84532 · Paid competitions &amp; withdrawals currently disabled
              </span>
            </div>

            {custodialUsdc.error ? (
              <div className="card-glass border-[var(--color-negative)] p-4 text-sm text-[var(--color-negative)]">
                {custodialUsdc.error}
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-3 sm:gap-4">
              <div className="card-glass p-4 sm:p-5">
                <div className="mb-1 text-xs uppercase tracking-wide text-[var(--color-text-tertiary)]">
                  Available USDC
                </div>
                <div className="font-mono text-xl font-bold text-[var(--color-text-primary)] sm:text-2xl">
                  {custodialUsdc.schemaAvailable
                    ? `${formatUSDC(custodialUsdc.availableBaseUnits)} USDC`
                    : 'Unavailable'}
                </div>
                <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                  {custodialUsdc.schemaAvailable
                    ? 'Verified on-chain balance ready for entry or withdrawal'
                    : 'Custodial USDC ledger is not enabled yet (distinct from 0 USDC)'}
                </p>
              </div>
              <div className="card-glass p-4 sm:p-5">
                <div className="mb-1 text-xs uppercase tracking-wide text-[var(--color-text-tertiary)]">
                  Reserved USDC
                </div>
                <div className="font-mono text-xl font-bold text-[var(--color-text-primary)] sm:text-2xl">
                  {custodialUsdc.schemaAvailable
                    ? `${formatUSDC(custodialUsdc.reservedBaseUnits)} USDC`
                    : 'Unavailable'}
                </div>
                <p className="mt-1 text-xs text-[var(--color-text-muted)]">Locked for active paid entries</p>
              </div>
              <div className="card-glass p-4 sm:p-5">
                <div className="mb-1 text-xs uppercase tracking-wide text-[var(--color-text-tertiary)]">
                  Pending Withdrawal
                </div>
                <div className="font-mono text-xl font-bold text-[var(--color-text-primary)] sm:text-2xl">
                  {custodialUsdc.schemaAvailable
                    ? `${formatUSDC(custodialUsdc.withdrawalPendingBaseUnits)} USDC`
                    : 'Unavailable'}
                </div>
                <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                  Automated signing disabled pending isolated KMS worker
                </p>
              </div>
            </div>

            <div className="card-glass p-4 sm:p-5 text-xs leading-relaxed text-[var(--color-text-secondary)]">
              <p className="font-semibold text-[var(--color-text-primary)]">
                How inbuilt custodial Base Sepolia USDC deposits work (no MetaMask connection required):
              </p>
              <p className="mt-1.5">
                {custodialUsdc.depositAddress ? (
                  <>
                    Send Base Sepolia native USDC (<span className="font-mono">{BASE_SEPOLIA_USDC_ADDRESS}</span>) from
                    any external wallet to your assigned deposit address:{' '}
                    <span className="font-mono font-semibold text-[var(--color-text-primary)]">
                      {custodialUsdc.depositAddress}
                    </span>
                    . Deposits credit automatically after 12 on-chain confirmations.
                  </>
                ) : (
                  <>
                    Deposit address provisioning and automated withdrawals are currently disabled while the platform
                    runs free-entry competitions. When enabled on Base Sepolia (Chain ID 84532), each account receives a
                    dedicated deposit address for native USDC (<span className="font-mono">{BASE_SEPOLIA_USDC_ADDRESS}</span>)
                    verified directly on-chain.
                  </>
                )}
              </p>
            </div>
          </section>

          {/* 3. Performance Points Wallet */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="section-title">Performance Points</h2>
              <span className="text-xs text-[var(--color-text-muted)]">
                Competition scoring results · Not USDC · Not FP budget
              </span>
            </div>

            {pointsWallet.error ? (
              <div className="card-glass border-[var(--color-negative)] p-4 text-sm text-[var(--color-negative)]">
                {pointsWallet.error}
              </div>
            ) : null}

            <div className="grid gap-3 sm:grid-cols-3 sm:gap-4">
              <div className="card-glass p-4 sm:p-5">
                <div className="mb-1.5 text-xs uppercase tracking-wide text-[var(--color-text-tertiary)]">
                  Current Balance
                </div>
                <div
                  className={cn(
                    'font-mono text-2xl font-bold tabular-nums sm:text-3xl',
                    pointsWallet.balance >= 0 ? 'text-[var(--color-text-primary)]' : 'text-[var(--color-negative)]'
                  )}
                >
                  {fmtPts(pointsWallet.balance)}
                </div>
              </div>
              <div className="card-glass p-4 sm:p-5">
                <div className="mb-1.5 text-xs uppercase tracking-wide text-[var(--color-text-tertiary)]">
                  Earned
                </div>
                <div className="font-mono text-2xl font-bold tabular-nums text-[var(--color-positive)] sm:text-3xl">
                  {fmtPts(pointsWallet.earned)}
                </div>
              </div>
              <div className="card-glass p-4 sm:p-5">
                <div className="mb-1.5 text-xs uppercase tracking-wide text-[var(--color-text-tertiary)]">
                  Lost / Debits
                </div>
                <div className="font-mono text-2xl font-bold tabular-nums text-[var(--color-negative)] sm:text-3xl">
                  {fmtPts(pointsWallet.lost)}
                </div>
              </div>
            </div>

            <div className="card-glass overflow-hidden">
              <div className="border-b border-[var(--color-border)] px-4 py-4 sm:px-5">
                <h3 className="text-sm font-semibold text-[var(--color-text-primary)]">
                  Performance Points Ledger
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-[var(--color-text-muted)]">
                  Append-only competition score ledger. Corrections use reversal/adjustment entries.
                </p>
              </div>
              {pointsWallet.entries.length === 0 ? (
                <div className="p-6 text-center text-sm leading-relaxed text-[var(--color-text-secondary)] sm:p-8">
                  No performance points transactions yet. Finalized, scored competitions will appear here.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[540px]">
                    <thead>
                      <tr className="border-b border-[var(--color-border)] bg-[var(--color-bg-secondary)]">
                        <th className="px-4 py-3 text-left text-xs font-semibold uppercase text-[var(--color-text-tertiary)]">
                          When
                        </th>
                        <th className="px-4 py-3 text-left text-xs font-semibold uppercase text-[var(--color-text-tertiary)]">
                          Reason
                        </th>
                        <th className="px-4 py-3 text-left text-xs font-semibold uppercase text-[var(--color-text-tertiary)]">
                          Competition
                        </th>
                        <th className="px-4 py-3 text-right text-xs font-semibold uppercase text-[var(--color-text-tertiary)]">
                          Delta
                        </th>
                        <th className="px-4 py-3 text-right text-xs font-semibold uppercase text-[var(--color-text-tertiary)]">
                          Balance After
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-border)]">
                      {pointsWallet.entries.map((e: PointsWalletSnapshot['entries'][number]) => (
                        <tr key={e.id}>
                          <td className="px-4 py-3 text-sm text-[var(--color-text-secondary)]">
                            {new Date(e.createdAt).toLocaleString()}
                          </td>
                          <td className="px-4 py-3 text-sm text-[var(--color-text-primary)]">{e.reason}</td>
                          <td className="px-4 py-3 font-mono text-xs text-[var(--color-text-tertiary)]">
                            {e.competitionId ?? '—'}
                          </td>
                          <td
                            className={cn(
                              'px-4 py-3 text-right font-mono text-sm',
                              e.delta >= 0 ? 'text-[var(--color-positive)]' : 'text-[var(--color-negative)]'
                            )}
                          >
                            {fmtPts(e.delta)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-sm text-[var(--color-text-primary)]">
                            {fmtPts(e.balanceAfter)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
