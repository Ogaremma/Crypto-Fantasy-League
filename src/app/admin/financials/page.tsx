import { requireAdminProfile } from '@backend/auth/guards';
import { getCustodialSigner } from '@backend/custodial-usdc/signer';
import { BASE_SEPOLIA_CHAIN_ID, BASE_SEPOLIA_USDC_ADDRESS } from '@/lib/custodial-usdc';
import { AdminPageHeader, StatusPill } from '@/components/admin/admin-ui';
import { BackButton } from '@/components/back-button';

export const dynamic = 'force-dynamic';

const DISABLED_OPERATIONS = [
  'Live Deposits',
  'Automated Withdrawals',
  'Paid Competition Entries',
  'On-Chain Prize Settlement',
  'Mainnet Transfers',
];

export default async function AdminFinancialsPage() {
  await requireAdminProfile();
  const signer = getCustodialSigner();
  const signerHealth = await signer.healthCheck();

  return (
    <div className="space-y-6">
      <BackButton fallbackHref="/admin" label="Back to Admin" />

      <AdminPageHeader
        title="Financial Activity & Reconciliation"
        description="Base Sepolia custodial USDC ledger status, isolated signing worker health, and financial guardrails. Paid competitions and automated withdrawals remain intentionally disabled."
      />

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className="card p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Target Network</h2>
            <StatusPill label="Base Sepolia" tone="primary" />
          </div>
          <p className="mt-2 font-mono text-xs text-[var(--color-text-secondary)]">
            Chain ID: {BASE_SEPOLIA_CHAIN_ID}
          </p>
          <p className="mt-1 truncate font-mono text-[11px] text-[var(--color-text-muted)]">
            USDC: {BASE_SEPOLIA_USDC_ADDRESS}
          </p>
        </div>

        <div className="card p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Signing Worker</h2>
            <StatusPill label={signerHealth.ready ? 'Ready' : 'Fail-Closed'} tone={signerHealth.ready ? 'success' : 'warning'} />
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[var(--color-text-tertiary)]">
            {signerHealth.reason}
          </p>
        </div>

        <div className="card p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">Platform Fee Rule</h2>
            <StatusPill label="5% Entries Only" tone="neutral" />
          </div>
          <p className="mt-2 text-xs leading-relaxed text-[var(--color-text-tertiary)]">
            5% (500 bps) applies strictly to accepted participant entry pools. Deposits and admin prize contributions carry 0% fee.
          </p>
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {DISABLED_OPERATIONS.map((operation) => (
          <div key={operation} className="card p-5">
            <div className="flex items-center justify-between gap-3">
              <h2 className="text-sm font-semibold">{operation}</h2>
              <StatusPill label="Disabled" tone="neutral" />
            </div>
            <p className="mt-3 text-sm leading-relaxed text-[var(--color-text-tertiary)]">
              Intentionally disabled until Base Sepolia escrow deployment, KMS signing worker provisioning, and explicit release approval.
            </p>
          </div>
        ))}
      </section>

      <section className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-6">
        <h2 className="text-base font-semibold">Finance &amp; Custody Guardrails</h2>
        <ul className="mt-4 grid gap-3 text-sm leading-relaxed text-[var(--color-text-tertiary)] lg:grid-cols-2">
          <li>Native USDC on Base Sepolia (84532) is the only configured token; Base Mainnet is disabled.</li>
          <li>No private keys are stored in Supabase, browser storage, or Vercel environment variables.</li>
          <li>Every custodial USDC movement requires balanced double-entry journal lines and idempotency keys.</li>
          <li>Deposits require &ge;12 on-chain confirmations and (chainId, txHash, logIndex) replay protection.</li>
          <li>No fake balances, simulated deposits, or unverified settlement credits are permitted.</li>
          <li>Fantasy Points (FP) and Performance Points remain strictly separate from USDC.</li>
        </ul>
      </section>
    </div>
  );
}
