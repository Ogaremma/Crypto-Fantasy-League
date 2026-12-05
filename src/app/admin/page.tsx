import Link from 'next/link';
import { getAdminSummary, getCurrentProfile } from '@backend/auth/guards';
import { getAdminCompetitionCounts } from '@backend/admin/data';
import { roleLabel } from '@shared/auth/roles';

export default async function AdminOverviewPage() {
  const [summary, profile, competitionCounts] = await Promise.all([
    getAdminSummary(),
    getCurrentProfile(),
    getAdminCompetitionCounts(),
  ]);

  return (
    <div className="space-y-8">
      <section>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--color-text-muted)]">
          Administration
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">Operations overview</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[var(--color-text-tertiary)]">
          Signed in as {profile?.display_name || profile?.username || 'an administrator'} (
          {roleLabel(profile?.role)}). This area is server-protected and not indexed.
        </p>
      </section>

      {summary ? (
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-label="Platform totals">
          <AdminStat label="Registered users" value={summary.users} />
          <AdminStat label="Administrators" value={summary.admins} />
          <AdminStat label="Wallets ready" value={summary.walletReady} />
          <AdminStat label="Wallets pending" value={summary.walletPending} />
        </section>
      ) : (
        <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-800 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-300">
          <p className="font-semibold">Operational totals unavailable.</p>
          <p className="mt-1 leading-relaxed">
            Add <code>SUPABASE_SERVICE_ROLE_KEY</code> to read aggregate counts. This key is
            server-only and must never be exposed with a <code>NEXT_PUBLIC_</code> prefix.
          </p>
        </section>
      )}

      {competitionCounts ? (
        <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-label="Competition totals">
          <AdminStat label="Upcoming / registration" value={competitionCounts.upcoming} />
          <AdminStat label="Live competitions" value={competitionCounts.live} />
          <AdminStat label="Completed / settled" value={competitionCounts.completed} />
          <AdminStat label="Paused" value={competitionCounts.paused} />
        </section>
      ) : null}

      <section className="grid gap-4 md:grid-cols-2">
        <AdminCard
          title="Competitions"
          description="Create, review and settle competitions. Financial actions remain disabled until the wallet and ledger layers are approved."
          href="/admin/competitions"
          action="Review competitions"
        />
        <AdminCard
          title="Users & roles"
          description="Inspect accounts and manage elevated roles. Role changes should be audited and limited to super administrators."
          href="/admin/users"
          action="Review users"
        />
        <AdminCard
          title="Wallet activity"
          description="Embedded-wallet provisioning is pending Privy configuration. No wallet addresses are fabricated in this environment."
          href="/admin/wallet-activity"
          action="View wallet status"
        />
        <AdminCard
          title="Audit logs"
          description="Privileged actions are recorded in admin_audit_logs. Financial and wallet events appear here once those features are enabled."
          href="/admin/audit-logs"
          action="View audit log"
        />
      </section>

      <section className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-5">
        <h2 className="text-sm font-semibold">Environment guardrails</h2>
        <ul className="mt-3 grid gap-2 text-sm text-[var(--color-text-tertiary)] sm:grid-cols-2">
          <li>· Native USDC on Base is the only platform asset.</li>
          <li>· Deposits, withdrawals and entry payments are disabled.</li>
          <li>· Mainnet transactions are disabled in this build.</li>
          <li>· Public pages must never expose email addresses.</li>
        </ul>
      </section>
    </div>
  );
}

function AdminStat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-5">
      <p className="text-sm text-[var(--color-text-tertiary)]">{label}</p>
      <p className="mt-2 font-mono text-3xl font-semibold tabular-nums">{value}</p>
    </div>
  );
}

function AdminCard({
  title,
  description,
  href,
  action,
}: {
  title: string;
  description: string;
  href: string;
  action: string;
}) {
  return (
    <div className="flex flex-col rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-5">
      <h2 className="text-base font-semibold">{title}</h2>
      <p className="mt-2 flex-1 text-sm leading-relaxed text-[var(--color-text-tertiary)]">
        {description}
      </p>
      <Link href={href} className="mt-4 text-sm font-semibold underline-offset-4 hover:underline">
        {action} →
      </Link>
    </div>
  );
}
