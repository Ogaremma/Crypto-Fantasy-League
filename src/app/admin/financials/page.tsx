import { requireAdminProfile } from '@backend/auth/guards';
import { getSupabaseServiceClient } from '@backend/supabase/server';
import { getCustodialSigner } from '@backend/custodial-usdc/signer';
import { getConfiguredEscrowAddress } from '@backend/escrow/client';
import { adminReleaseWithdrawalAction } from '@backend/admin/actions';
import { getMinDepositConfirmations } from '@/lib/config';
import { BASE_SEPOLIA_CHAIN_ID, BASE_SEPOLIA_USDC_ADDRESS } from '@/lib/custodial-usdc';
import { formatUSDC, formatUtcTimestamp } from '@/lib/formatters';
import { AdminNotice, AdminPageHeader, StatusPill } from '@/components/admin/admin-ui';
import { BackButton } from '@/components/back-button';

export const dynamic = 'force-dynamic';

type FinancialOverview = {
  schemaAvailable: boolean;
  totals: {
    userAvailable: bigint;
    userReserved: bigint;
    competitionPools: bigint;
    withdrawalPending: bigint;
    platformFeeTreasury: bigint;
  };
  recentDeposits: Array<{
    id: string;
    tx_hash: string;
    amount_base_units: string;
    confirmations: number;
    to_address: string;
    created_at: string;
  }>;
  recentWithdrawals: Array<{
    id: string;
    destination_address: string;
    amount_base_units: string;
    status: string;
    tx_hash: string | null;
    failure_reason: string | null;
    created_at: string;
  }>;
  recentEscrowTxs: Array<{
    id: string;
    tx_type: string;
    tx_hash: string | null;
    status: string;
    confirmations: number;
    created_at: string;
  }>;
  recentAdminFunds: Array<{
    id: string;
    competition_id: string;
    admin_wallet_address: string;
    amount_base_units: string;
    confirmations: number;
    tx_hash: string;
    verification_status: string;
    created_at: string;
  }>;
};

async function loadAdminFinancialOverview(): Promise<FinancialOverview> {
  const empty: FinancialOverview = {
    schemaAvailable: false,
    totals: {
      userAvailable: 0n,
      userReserved: 0n,
      competitionPools: 0n,
      withdrawalPending: 0n,
      platformFeeTreasury: 0n,
    },
    recentDeposits: [],
    recentWithdrawals: [],
    recentEscrowTxs: [],
    recentAdminFunds: [],
  };
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) return empty;

  try {
    const service = getSupabaseServiceClient();
    const [accRes, depRes, wdRes, etxRes, adminFundRes] = await Promise.all([
      (service.from('usdc_accounts' as any) as any).select('account_type,balance_base_units').limit(5000),
      (service.from('usdc_deposit_events' as any) as any)
        .select('id,tx_hash,amount_base_units,confirmations,to_address,created_at')
        .order('created_at', { ascending: false })
        .limit(15),
      (service.from('usdc_withdrawals' as any) as any)
        .select('id,destination_address,amount_base_units,status,tx_hash,failure_reason,created_at')
        .order('created_at', { ascending: false })
        .limit(15),
      (service.from('escrow_transactions' as any) as any)
        .select('id,tx_type,tx_hash,status,confirmations,created_at')
        .order('created_at', { ascending: false })
        .limit(15),
      (service.from('competition_admin_contributions' as any) as any)
        .select('id,competition_id,admin_wallet_address,amount_base_units,confirmations,tx_hash,verification_status,created_at')
        .order('created_at', { ascending: false })
        .limit(15),
    ]);

    if (accRes.error) {
      return empty;
    }

    const totals = { ...empty.totals };
    for (const row of (accRes.data ?? []) as Array<{ account_type: string; balance_base_units: string | number }>) {
      const val = BigInt(row.balance_base_units ?? 0);
      if (row.account_type === 'user_available') totals.userAvailable += val;
      else if (row.account_type === 'user_reserved') totals.userReserved += val;
      else if (row.account_type === 'competition_entry_pool' || row.account_type === 'competition_admin_pool') {
        totals.competitionPools += val;
      } else if (row.account_type === 'withdrawal_pending') totals.withdrawalPending += val;
      else if (row.account_type === 'platform_fee_treasury') totals.platformFeeTreasury += val;
    }

    return {
      schemaAvailable: true,
      totals,
      recentDeposits: (depRes.data ?? []) as FinancialOverview['recentDeposits'],
      recentWithdrawals: (wdRes.data ?? []) as FinancialOverview['recentWithdrawals'],
      recentEscrowTxs: (etxRes.data ?? []) as FinancialOverview['recentEscrowTxs'],
      recentAdminFunds: adminFundRes.error
        ? []
        : ((adminFundRes.data ?? []) as FinancialOverview['recentAdminFunds']),
    };
  } catch {
    return empty;
  }
}

export default async function AdminFinancialsPage({
  searchParams,
}: {
  searchParams?: Promise<{ message?: string; tone?: string }>;
}) {
  await requireAdminProfile();
  const sp = (await searchParams) ?? {};
  const signer = getCustodialSigner();
  const [signerHealth, overview] = await Promise.all([
    signer.healthCheck(),
    loadAdminFinancialOverview(),
  ]);
  const escrowAddress = getConfiguredEscrowAddress();
  const minConfirmations = getMinDepositConfirmations();

  return (
    <div className="space-y-6">
      <BackButton fallbackHref="/admin" label="Back to Admin" />

      <AdminPageHeader
        title="Financial Activity & Reconciliation"
        description="Base Sepolia custodial USDC double-entry balances, CompetitionEscrow binding, verified admin prize funding, isolated signing worker health, and financial guardrails."
      />

      <AdminNotice message={sp.message} tone={sp.tone} />

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className="card p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Target Network &amp; Escrow</h2>
            <StatusPill label="Base Sepolia" tone="primary" />
          </div>
          <p className="mt-2 font-mono text-xs text-[var(--color-text-secondary)]">
            Chain ID: {BASE_SEPOLIA_CHAIN_ID} · Confirmations: &ge;{minConfirmations}
          </p>
          <p className="mt-1 truncate font-mono text-[11px] text-[var(--color-text-muted)]">
            USDC: {BASE_SEPOLIA_USDC_ADDRESS}
          </p>
          <p className="mt-1 truncate font-mono text-[11px] text-[var(--color-text-muted)]">
            Escrow: {escrowAddress ?? 'Not configured (awaiting approved deploy)'}
          </p>
        </div>

        <div className="card p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Withdrawal Signing Worker</h2>
            <StatusPill label={signerHealth.ready ? 'Ready' : 'Fail-Closed'} tone={signerHealth.ready ? 'success' : 'warning'} />
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[var(--color-text-tertiary)]">
            {signerHealth.reason}
          </p>
        </div>

        <div className="card p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Platform Fee Policy</h2>
            <StatusPill label="5% Combined Gross" tone="neutral" />
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[var(--color-text-tertiary)]">
            0% deposit fee, no extra entry surcharge. 5% (500 bps) applies to total gross competition funding (participant entries + admin contributions, incl. admin-funded free contests); 95% goes to prizes. Cancelled competitions refund 100% gross (0% fee retained).
          </p>
        </div>
      </section>

      {overview.schemaAvailable ? (
        <>
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
            <LedgerMetric label="User Available" value={`${formatUSDC(overview.totals.userAvailable)} USDC`} />
            <LedgerMetric label="User Reserved" value={`${formatUSDC(overview.totals.userReserved)} USDC`} />
            <LedgerMetric label="Competition Pools" value={`${formatUSDC(overview.totals.competitionPools)} USDC`} />
            <LedgerMetric label="Withdrawal Pending" value={`${formatUSDC(overview.totals.withdrawalPending)} USDC`} />
            <LedgerMetric label="Platform Fee Treasury" value={`${formatUSDC(overview.totals.platformFeeTreasury)} USDC`} />
          </section>

          <section className="grid gap-6 lg:grid-cols-2">
            <div className="card p-5">
              <h2 className="text-sm font-semibold">Recent Verified Base Sepolia Deposits</h2>
              {overview.recentDeposits.length === 0 ? (
                <p className="mt-3 text-xs text-[var(--color-text-muted)]">No verified deposits recorded yet.</p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[420px] text-xs">
                    <thead>
                      <tr className="border-b border-[var(--color-border)] text-left text-[var(--color-text-tertiary)]">
                        <th className="py-2 pr-2">When</th>
                        <th className="py-2 pr-2">Amount</th>
                        <th className="py-2 pr-2">Confs</th>
                        <th className="py-2">Tx</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-border)]">
                      {overview.recentDeposits.map((d) => (
                        <tr key={d.id}>
                          <td className="py-2 pr-2 text-[var(--color-text-secondary)]">{formatUtcTimestamp(d.created_at)}</td>
                          <td className="py-2 pr-2 font-mono text-[var(--color-positive)]">+{formatUSDC(BigInt(d.amount_base_units))} USDC</td>
                          <td className="py-2 pr-2 font-mono">{d.confirmations}</td>
                          <td className="py-2 font-mono">
                            <a href={`https://sepolia.basescan.org/tx/${d.tx_hash}`} target="_blank" rel="noreferrer" className="underline">
                              {d.tx_hash.slice(0, 10)}…
                            </a>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="card p-5">
              <h2 className="text-sm font-semibold">Withdrawal Queue (Fail-Closed Until KMS)</h2>
              {overview.recentWithdrawals.length === 0 ? (
                <p className="mt-3 text-xs text-[var(--color-text-muted)]">No withdrawal requests recorded.</p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[460px] text-xs">
                    <thead>
                      <tr className="border-b border-[var(--color-border)] text-left text-[var(--color-text-tertiary)]">
                        <th className="py-2 pr-2">When</th>
                        <th className="py-2 pr-2">Amount</th>
                        <th className="py-2 pr-2">Status</th>
                        <th className="py-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-border)]">
                      {overview.recentWithdrawals.map((w) => (
                        <tr key={w.id}>
                          <td className="py-2 pr-2 text-[var(--color-text-secondary)]">{formatUtcTimestamp(w.created_at)}</td>
                          <td className="py-2 pr-2 font-mono">{formatUSDC(BigInt(w.amount_base_units))} USDC</td>
                          <td className="py-2 pr-2 capitalize">{w.status.replaceAll('_', ' ')}</td>
                          <td className="py-2 text-right">
                            {w.status === 'signing_disabled' || w.status === 'queued' ? (
                              <form action={adminReleaseWithdrawalAction}>
                                <input type="hidden" name="withdrawalId" value={w.id} />
                                <button type="submit" className="text-xs font-medium text-[var(--color-accent)] hover:underline">
                                  Release Reservation
                                </button>
                              </form>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>

          <section className="grid gap-6 lg:grid-cols-2">
            <div className="card p-5">
              <h2 className="text-sm font-semibold">Verified Admin Prize Contributions</h2>
              {overview.recentAdminFunds.length === 0 ? (
                <p className="mt-3 text-xs text-[var(--color-text-muted)]">No verified on-chain admin prize funding transactions yet.</p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[420px] text-xs">
                    <thead>
                      <tr className="border-b border-[var(--color-border)] text-left text-[var(--color-text-tertiary)]">
                        <th className="py-2 pr-2">When</th>
                        <th className="py-2 pr-2">Gross Amount</th>
                        <th className="py-2 pr-2">Status</th>
                        <th className="py-2">Tx</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-border)]">
                      {overview.recentAdminFunds.map((f) => (
                        <tr key={f.id}>
                          <td className="py-2 pr-2 text-[var(--color-text-secondary)]">{formatUtcTimestamp(f.created_at)}</td>
                          <td className="py-2 pr-2 font-mono text-[var(--color-positive)]">{formatUSDC(BigInt(f.amount_base_units))} USDC</td>
                          <td className="py-2 pr-2">{f.verification_status}</td>
                          <td className="py-2 font-mono">
                            <a href={`https://sepolia.basescan.org/tx/${f.tx_hash}`} target="_blank" rel="noreferrer" className="underline">
                              {f.tx_hash.slice(0, 10)}…
                            </a>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="card p-5">
              <h2 className="text-sm font-semibold">Verified Escrow Transactions</h2>
              {overview.recentEscrowTxs.length === 0 ? (
                <p className="mt-3 text-xs text-[var(--color-text-muted)]">No verified CompetitionEscrow transactions yet.</p>
              ) : (
                <div className="mt-3 overflow-x-auto">
                  <table className="w-full min-w-[420px] text-xs">
                    <thead>
                      <tr className="border-b border-[var(--color-border)] text-left text-[var(--color-text-tertiary)]">
                        <th className="py-2 pr-2">Type</th>
                        <th className="py-2 pr-2">Status</th>
                        <th className="py-2 pr-2">Confs</th>
                        <th className="py-2">Tx</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--color-border)]">
                      {overview.recentEscrowTxs.map((t) => (
                        <tr key={t.id}>
                          <td className="py-2 pr-2 capitalize">{t.tx_type.replaceAll('_', ' ')}</td>
                          <td className="py-2 pr-2">{t.status}</td>
                          <td className="py-2 pr-2 font-mono">{t.confirmations}</td>
                          <td className="py-2 font-mono">
                            {t.tx_hash ? (
                              <a href={`https://sepolia.basescan.org/tx/${t.tx_hash}`} target="_blank" rel="noreferrer" className="underline">
                                {t.tx_hash.slice(0, 10)}…
                              </a>
                            ) : (
                              '—'
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </section>
        </>
      ) : (
        <section className="card p-5 text-sm text-[var(--color-text-secondary)]">
          Custodial USDC double-entry tables (`20261209000002_base_sepolia_custodial_usdc.sql`) are not yet applied in this database environment. Live financial ledger tables appear automatically once the migration is applied to staging.
        </section>
      )}

      <section className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-6">
        <h2 className="text-base font-semibold">Finance &amp; Custody Guardrails</h2>
        <ul className="mt-4 grid gap-3 text-sm leading-relaxed text-[var(--color-text-tertiary)] lg:grid-cols-2">
          <li>Native USDC on Base Sepolia (84532) is the only configured token; Base Mainnet is disabled.</li>
          <li>No private keys are stored in Supabase, browser storage, or Vercel environment variables.</li>
          <li>Every custodial USDC movement requires balanced double-entry journal lines and idempotency keys.</li>
          <li>Deposits and escrow actions require &ge;12 on-chain confirmations before DB confirmation.</li>
          <li>No fake balances, simulated deposits, or unverified settlement credits are permitted.</li>
          <li>Automated withdrawals fail closed until an isolated KMS/HSM/MPC signing worker is provisioned.</li>
        </ul>
      </section>
    </div>
  );
}

function LedgerMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="card p-4">
      <div className="text-xs uppercase tracking-wider text-[var(--color-text-tertiary)]">{label}</div>
      <div className="mt-1 font-mono text-lg font-bold text-[var(--color-text-primary)]">{value}</div>
    </div>
  );
}
