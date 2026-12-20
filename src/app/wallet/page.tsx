import { redirect } from 'next/navigation';
import { getCurrentUser } from '@backend/auth/guards';
import { isDepositWatcherEnabled, isSupabaseConfigured } from '@/lib/config';
import { loadPointsWalletForCurrentUser, type PointsWalletSnapshot } from '@backend/wallet/data';
import { loadCustodialUsdcWalletForCurrentUser } from '@backend/custodial-usdc/service';
import { isTurnkeyPasskeyEnrollmentEnabled, listActivePasskeysForUser } from '@backend/wallet/passkey';
import { isParticipantTxEnabled } from '@backend/wallet/tx-authorization';
import { isPaidUsdcEntryEnabled } from '@backend/escrow/competition-entry';
import { formatUSDC } from '@/lib/formatters';
import { AppHeader } from '@/components/app-header';
import { BackButton } from '@/components/back-button';
import { CustodialUsdcActions } from './CustodialUsdcActions';
import { cn } from '@/lib/utils';

export const dynamic = 'force-dynamic';

function fmtPts(n: number): string {
  const sign = n > 0 ? '+' : '';
  return `${sign}${n.toFixed(2)}`;
}

export default async function WalletPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="min-h-screen bg-[var(--color-bg-primary)] p-4 text-[var(--color-negative)] sm:p-8">
        Supabase is not configured.
      </div>
    );
  }

  const user = await getCurrentUser();
  if (!user) redirect('/login?next=/wallet');

  const [pointsWallet, custodialUsdc, passkeys] = await Promise.all([
    loadPointsWalletForCurrentUser(),
    loadCustodialUsdcWalletForCurrentUser(),
    listActivePasskeysForUser(user.id),
  ]);
  const depositVerificationEnabled = isDepositWatcherEnabled();
  const passkeyEnrollmentEnabled = isTurnkeyPasskeyEnrollmentEnabled();
  const participantTxEnabled = isParticipantTxEnabled();
  const paidEntryEnabled = isPaidUsdcEntryEnabled();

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
              Performance Points and USDC are tracked separately and never mixed. Team salaries use a fixed 500-point budget that is not stored in a wallet.
            </p>
          </div>

          {/* 1. In-App Base Sepolia USDC Wallet (No External Wallet Connect · Swaps Disabled) */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="section-title">In-App USDC Wallet (Base Sepolia)</h2>
              <span className="text-xs text-[var(--color-text-muted)]">
                Chain ID 84532 · No external wallet connection required · Swaps disabled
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
                    ? paidEntryEnabled || participantTxEnabled
                      ? 'Confirmed Base Sepolia USDC available for entries and withdrawals.'
                      : 'Recorded USDC balance. Paid entry and on-chain sends are disabled.'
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

            <CustodialUsdcActions
              schemaAvailable={custodialUsdc.schemaAvailable}
              depositAddress={custodialUsdc.depositAddress}
              walletProvisionStatus={custodialUsdc.walletProvisionStatus ?? null}
              walletProvisionMessage={custodialUsdc.walletProvisionMessage ?? null}
              availableBaseUnitsStr={custodialUsdc.availableBaseUnits.toString()}
              depositVerificationEnabled={depositVerificationEnabled}
              passkeyEnrollmentEnabled={passkeyEnrollmentEnabled}
              participantTxEnabled={participantTxEnabled}
              initialPasskeys={passkeys}
              withdrawals={custodialUsdc.withdrawals.map((w) => ({
                id: w.id,
                destinationAddress: w.destinationAddress,
                amountBaseUnitsStr: w.amountBaseUnits.toString(),
                status: w.status,
                txHash: w.txHash,
                failureReason: w.failureReason,
                createdAt: w.createdAt,
              }))}
              transactions={custodialUsdc.transactions.map((t) => ({
                id: t.id,
                entryType: t.entryType,
                direction: t.direction,
                amountBaseUnitsStr: t.amountBaseUnits.toString(),
                balanceAfterBaseUnitsStr: t.balanceAfterBaseUnits.toString(),
                competitionId: t.competitionId,
                txHash: t.txHash,
                createdAt: t.createdAt,
              }))}
              prizeClaims={custodialUsdc.prizeClaims.map((c) => ({
                id: c.id,
                competitionId: c.competitionId,
                competitionName: c.competitionName,
                amountBaseUnitsStr: c.amountBaseUnits.toString(),
                status: c.status,
                creditStatus: c.creditStatus,
                claimTxHash: c.claimTxHash,
                claimedAt: c.claimedAt,
                creditedAt: c.creditedAt,
                creditError: c.creditError,
              }))}
            />
          </section>

          {/* 2. Performance Points Wallet */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="section-title">Performance Points</h2>
              <span className="text-xs text-[var(--color-text-muted)]">
                Competition scoring results · Not USDC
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
