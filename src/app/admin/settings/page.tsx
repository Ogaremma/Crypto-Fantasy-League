import {
  env,
  getEscrowContractAddress,
  getEscrowDeploymentBlock,
  isPrivyConfigured,
  isSupabaseConfigured,
  CHAIN_CONFIG,
  USDC_CONFIG,
} from '@/lib/config';
import { isPaidUsdcEntryEnabled } from '@backend/escrow/competition-entry';
import { AdminPageHeader, StatusPill } from '@/components/admin/admin-ui';

function ConfigRow({
  label,
  value,
  tone = 'neutral',
}: {
  label: string;
  value: string;
  tone?: 'success' | 'warning' | 'danger' | 'neutral';
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--color-border)] py-3 last:border-0 sm:gap-4">
      <span className="text-sm text-[var(--color-text-tertiary)]">{label}</span>
      <StatusPill label={value} tone={tone} />
    </div>
  );
}

export default function AdminSettingsPage() {
  const supabaseReady = isSupabaseConfigured();
  const serviceReady = Boolean(env.SUPABASE_SERVICE_ROLE_KEY);
  const privyReady = isPrivyConfigured();
  const mainnetEnabled = env.NEXT_PUBLIC_ENABLE_MAINNET;
  const escrowAddress = getEscrowContractAddress();
  const escrowDeploymentBlock = getEscrowDeploymentBlock();
  const paidEntryEnabled = isPaidUsdcEntryEnabled();

  return (
    <div className="space-y-8">
      <AdminPageHeader
        title="Settings"
        description="Read-only operational configuration. Secrets are never rendered. Changes belong in the hosting environment or Supabase dashboard."
      />

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="card p-6">
          <h2 className="text-base font-semibold">Identity & data</h2>
          <div className="mt-3">
            <ConfigRow
              label="Supabase Auth"
              value={supabaseReady ? 'Configured' : 'Missing client config'}
              tone={supabaseReady ? 'success' : 'warning'}
            />
            <ConfigRow
              label="Service-role operations"
              value={serviceReady ? 'Available server-side' : 'Not configured'}
              tone={serviceReady ? 'success' : 'warning'}
            />
            <ConfigRow label="Email delivery" value="Supabase dashboard" tone="neutral" />
            <ConfigRow label="MFA" value="TOTP enabled" tone="success" />
            <ConfigRow label="Google OAuth" value="Dashboard-managed" tone="neutral" />
          </div>
        </div>

        <div className="card p-6">
          <h2 className="text-base font-semibold">Chain & assets</h2>
          <div className="mt-3">
            <ConfigRow label="Network" value={CHAIN_CONFIG.name} tone="neutral" />
            <ConfigRow label="Chain ID" value={String(CHAIN_CONFIG.id)} tone="neutral" />
            <ConfigRow
              label="Mainnet"
              value={mainnetEnabled ? 'Enabled' : 'Disabled'}
              tone={mainnetEnabled ? 'danger' : 'success'}
            />
            <ConfigRow label="Asset" value={USDC_CONFIG.symbol} tone="neutral" />
            <ConfigRow
              label="USDC contract"
              value={`${USDC_CONFIG.address.slice(0, 6)}...${USDC_CONFIG.address.slice(-4)}`}
              tone="neutral"
            />
            <ConfigRow label="Decimals" value={String(USDC_CONFIG.decimals)} tone="neutral" />
            <ConfigRow
              label="CompetitionEscrow"
              value={escrowAddress ? `${escrowAddress.slice(0, 6)}...${escrowAddress.slice(-4)}` : 'Not configured'}
              tone={escrowAddress ? 'success' : 'warning'}
            />
            <ConfigRow
              label="Escrow deploy block"
              value={escrowDeploymentBlock !== undefined ? escrowDeploymentBlock.toString() : 'Not set'}
              tone="neutral"
            />
          </div>
        </div>

        <div className="card p-6">
          <h2 className="text-base font-semibold">Wallet provider</h2>
          <div className="mt-3">
            <ConfigRow
              label="Privy"
              value={privyReady ? 'Configured' : 'Not configured'}
              tone={privyReady ? 'success' : 'warning'}
            />
            <ConfigRow label="Identity source" value="Supabase Auth" tone="neutral" />
            <ConfigRow label="Auto-provisioning" value="Disabled" tone="success" />
            <ConfigRow label="Signing" value="Disabled" tone="success" />
            <ConfigRow label="Deposits / withdrawals" value="Disabled" tone="success" />
          </div>
        </div>

        <div className="card p-6">
          <h2 className="text-base font-semibold">Operational posture</h2>
          <div className="mt-3">
            <ConfigRow label="Demo data" value={env.NEXT_PUBLIC_DEMO_MODE ? 'Labeled demo' : 'Off'} tone="neutral" />
            <ConfigRow label="Testnet operations" value={env.NEXT_PUBLIC_ENABLE_TESTNET ? 'Allowed' : 'Disabled'} tone="neutral" />
            <ConfigRow
              label="Paid USDC entry"
              value={paidEntryEnabled ? 'Enabled' : 'Disabled'}
              tone={paidEntryEnabled ? 'warning' : 'success'}
            />
            <ConfigRow
              label="On-chain escrow verification"
              value={escrowAddress ? 'Active (≥12 confs)' : 'Awaiting address'}
              tone={escrowAddress ? 'success' : 'neutral'}
            />
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-6">
        <h2 className="text-base font-semibold">Deployment checklist</h2>
        <ol className="mt-4 grid gap-3 text-sm leading-relaxed text-[var(--color-text-tertiary)] lg:grid-cols-2">
          <li>1. Apply all Supabase migrations, including admin competition controls.</li>
          <li>2. Set production site URL and auth redirect URLs in Supabase.</li>
          <li>3. Configure SMTP and verify email templates before inviting users.</li>
          <li>4. Add the service-role key only to the server environment.</li>
          <li>5. Bootstrap administrators with real auth user IDs.</li>
          <li>6. Keep mainnet and financial operations disabled until approved.</li>
        </ol>
        <p className="mt-4 text-sm text-[var(--color-text-tertiary)]">
          Authentication setup details are documented in <code>docs/auth-setup.md</code>.
        </p>
      </section>
    </div>
  );
}
