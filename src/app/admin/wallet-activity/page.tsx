import { getAdminWallets } from '@backend/admin/data';
import {
  AdminEmptyState,
  AdminPageHeader,
  AdminServiceNotice,
  StatusPill,
  formatAdminDate,
  shortenIdentifier,
} from '@/components/admin/admin-ui';

export default async function AdminWalletActivityPage() {
  const { wallets, error } = await getAdminWallets();

  return (
    <div className="space-y-8">
      <AdminPageHeader
        title="Wallet activity"
        description="Read-only visibility into wallet provisioning records. No addresses are fabricated, no deposits or withdrawals are enabled, and no signing occurs from this interface."
      />

      {error ? <AdminServiceNotice error={error} /> : null}

      {!error && wallets.length === 0 ? (
        <AdminEmptyState
          title="No wallet records"
          description="Wallet rows appear only after Privy provisioning and Supabase identity linking are configured and explicitly approved. Empty is the honest state in this environment."
        />
      ) : null}

      {wallets.length > 0 ? (
        <div className="table-shell overflow-x-auto">
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead className="border-b border-[var(--color-border)] bg-[var(--color-bg-secondary)] text-xs uppercase tracking-wide text-[var(--color-text-muted)]">
              <tr>
                <th className="px-4 py-3 font-medium">User</th>
                <th className="px-4 py-3 font-medium">Provider</th>
                <th className="px-4 py-3 font-medium">Chain</th>
                <th className="px-4 py-3 font-medium">Address</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Updated</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-border)]">
              {wallets.map((wallet) => (
                <tr key={wallet.id} className="align-top">
                  <td className="px-4 py-4 font-mono text-xs">
                    {shortenIdentifier(wallet.user_id, 5)}
                  </td>
                  <td className="px-4 py-4 text-xs">{wallet.provider}</td>
                  <td className="px-4 py-4 text-xs">{wallet.chain_id}</td>
                  <td className="px-4 py-4 font-mono text-xs break-all">
                    {wallet.address ?? 'Not assigned'}
                  </td>
                  <td className="px-4 py-4">
                    <StatusPill
                      label={wallet.status.replaceAll('_', ' ')}
                      tone={wallet.status === 'ready' ? 'success' : wallet.status === 'failed' ? 'danger' : 'warning'}
                    />
                    {wallet.last_error ? (
                      <p className="mt-2 max-w-xs text-xs text-[var(--color-text-tertiary)]">
                        {wallet.last_error}
                      </p>
                    ) : null}
                  </td>
                  <td className="px-4 py-4 text-xs text-[var(--color-text-tertiary)]">
                    {formatAdminDate(wallet.updated_at)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <section className="grid gap-4 md:grid-cols-2">
        <div className="card p-5">
          <h2 className="text-sm font-semibold">Custody policy</h2>
          <p className="mt-2 text-sm leading-relaxed text-[var(--color-text-tertiary)]">
            This interface never creates keys, signs transactions or requests seed phrases. Wallet
            provisioning must happen server-side through an approved provider integration.
          </p>
        </div>
        <div className="card p-5">
          <h2 className="text-sm font-semibold">Asset policy</h2>
          <p className="mt-2 text-sm leading-relaxed text-[var(--color-text-tertiary)]">
            Only native USDC is accepted. Base Sepolia is the development chain. Base mainnet
            operations remain disabled until explicitly approved.
          </p>
        </div>
      </section>
    </div>
  );
}
