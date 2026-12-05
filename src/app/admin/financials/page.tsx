import { AdminPageHeader, StatusPill } from '@/components/admin/admin-ui';

const DISABLED_OPERATIONS = [
  'Deposits',
  'Withdrawals',
  'Entry payments',
  'Prize payouts',
  'Refunds',
  'Mainnet transfers',
];

export default function AdminFinancialsPage() {
  return (
    <div className="space-y-8">
      <AdminPageHeader
        title="Financial activity"
        description="Financial operations are intentionally disabled in this milestone. There are no live balances, payment records or custody operations to manage here."
      />

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {DISABLED_OPERATIONS.map((operation) => (
          <div key={operation} className="card p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold">{operation}</h2>
              <StatusPill label="Disabled" tone="neutral" />
            </div>
            <p className="mt-3 text-sm leading-relaxed text-[var(--color-text-tertiary)]">
              No request, transfer or ledger entry can be created from this interface.
            </p>
          </div>
        ))}
      </section>

      <section className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-6">
        <h2 className="text-base font-semibold">Finance guardrails</h2>
        <ul className="mt-4 grid gap-3 text-sm leading-relaxed text-[var(--color-text-tertiary)] lg:grid-cols-2">
          <li>Native USDC is the only accepted asset.</li>
          <li>Base Sepolia is the only development network.</li>
          <li>No fake balances or transaction hashes are generated.</li>
          <li>No wallet keys, signing or custody actions occur here.</li>
          <li>Any financial feature requires a separate approved milestone.</li>
          <li>Demo figures elsewhere in the product remain clearly labeled.</li>
        </ul>
      </section>
    </div>
  );
}
