import Link from 'next/link';
import { requireAdminProfile } from '@backend/auth/guards';
import { getAdminChainTxIntents } from '@backend/admin/tx-intents-data';
import { requeueRetryableTxIntentAction } from '@backend/admin/tx-intent-actions';
import { isLocalControlPlaneEnabled } from '@backend/signing/control-plane';
import { AdminNotice, AdminPageHeader, AdminServiceNotice, StatusPill, formatAdminDate } from '@/components/admin/admin-ui';

export const dynamic = 'force-dynamic';

function statusTone(status: string): 'success' | 'warning' | 'danger' | 'neutral' | 'primary' {
  if (status === 'confirmed') return 'success';
  if (status === 'submitted' || status === 'processing' || status === 'claimed' || status === 'pending') return 'primary';
  if (status === 'retryable_failed') return 'warning';
  if (status === 'failed' || status === 'cancelled' || status === 'blocked') return 'danger';
  return 'neutral';
}

function short(v: string | null | undefined, n = 10): string {
  if (!v) return '—';
  return v.length > n ? `${v.slice(0, n)}…` : v;
}

export default async function AdminTxIntentsPage({
  searchParams,
}: {
  searchParams: Promise<{ message?: string; tone?: string }>;
}) {
  await requireAdminProfile();
  const sp = await searchParams;
  const { intents, schemaAvailable, error } = await getAdminChainTxIntents(150);
  const localOnly = isLocalControlPlaneEnabled();

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Transaction Intents"
        description="Admin-initiated on-chain intent records (local-Anvil control plane only). Creating an intent does NOT broadcast a transaction; the isolated worker processes intents outside Next.js."
        actions={<Link href="/admin/tx-intents" className="btn-secondary">Refresh</Link>}
      />
      <AdminNotice message={sp.message} tone={sp.tone} />
      {error ? <AdminServiceNotice error={error} /> : null}

      <section className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] px-4 py-3 text-xs text-[var(--color-text-secondary)]">
        <div className="flex flex-wrap gap-2 items-center">
          <StatusPill
            label={localOnly ? 'Local Anvil control plane enabled' : 'Control plane disabled outside local Anvil'}
            tone={localOnly ? 'success' : 'neutral'}
          />
          <StatusPill
            label={schemaAvailable ? 'Tx-intent schema present' : 'Tx-intent schema not applied'}
            tone={schemaAvailable ? 'primary' : 'warning'}
          />
          <StatusPill label="Real-network signing disabled" tone="success" />
          <StatusPill label="No worker in Next.js" tone="neutral" />
        </div>
        <p className="mt-2 text-[var(--color-text-muted)]">Retry = reprocess the same intent record by worker; it must not create a duplicate blockchain payment/tx when an intent already has a tx hash or confirmed status.</p>
      </section>

      {!schemaAvailable && !error ? (
        <section className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-6 text-sm text-[var(--color-text-secondary)]">
          <p className="font-semibold text-[var(--color-text-primary)]">
            Transaction intents dashboard is safely disabled in this environment.
          </p>
          <p className="mt-2 leading-relaxed">
            The <code className="font-mono text-xs">chain_tx_intents</code> tables (pending migrations{' '}
            <code className="font-mono text-xs">20261211000006</code> and{' '}
            <code className="font-mono text-xs">20261212000007</code>) are not applied to this Supabase database yet.
            Local-Anvil signing controls remain disabled in Preview and Production, and no blockchain transactions can be initiated here.
          </p>
        </section>
      ) : (
        <section className="card overflow-hidden">
          <div className="border-b border-[var(--color-border)] px-4 py-4 sm:px-6">
            <h2 className="section-title">Recent intents</h2>
            <p className="mt-1 text-sm text-[var(--color-text-tertiary)]">Shows operation type, status, tx hash, confirmations, and safe failure reason.</p>
          </div>
          {intents.length === 0 ? (
            <div className="p-6 text-sm text-[var(--color-text-muted)]">No transaction intents recorded.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="bg-[var(--color-bg-secondary)] text-left text-[var(--color-text-tertiary)]">
                  <tr>
                    <th className="px-4 py-3 font-medium">Created</th>
                    <th className="px-4 py-3 font-medium">Operation</th>
                    <th className="px-4 py-3 font-medium">Competition</th>
                    <th className="px-4 py-3 font-medium">Amount</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 font-medium">Tx / Confirmations</th>
                    <th className="px-4 py-3 font-medium">Failure / Retry</th>
                  </tr>
                </thead>
                <tbody>
                  {intents.map((i) => (
                    <tr key={i.id} className="border-t border-[var(--color-border)] align-top">
                      <td className="px-4 py-3 text-xs text-[var(--color-text-secondary)]">
                        <div>{formatAdminDate(i.created_at)}</div>
                        <div className="mt-1 font-mono text-[10px] text-[var(--color-text-muted)]">{short(i.id, 13)}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-[var(--color-text-primary)]">{i.kind.replaceAll('_', ' ')}</div>
                        <div className="mt-1 text-[10px] text-[var(--color-text-muted)]">idempotency: <span className="font-mono">{short(i.idempotency_key, 28)}</span></div>
                        <div className="mt-1 text-[10px] text-[var(--color-text-muted)]">requested by: {i.requested_by_role}{i.requested_by_user_id ? ` (${short(i.requested_by_user_id, 8)})` : ''}</div>
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--color-text-secondary)]">
                        <div>DB: {i.related_competition_id ? <span className="font-mono">{short(i.related_competition_id, 8)}</span> : '—'}</div>
                        <div className="mt-1">Escrow: {i.related_escrow_competition_id ? `#${i.related_escrow_competition_id}` : '—'}</div>
                      </td>
                      <td className="px-4 py-3 text-xs">
                        <div>{i.amount_base_units ? `${i.amount_base_units} base units` : '—'}</div>
                        <div className="mt-1 text-[var(--color-text-muted)]">chain {i.chain_id}</div>
                      </td>
                      <td className="px-4 py-3">
                        <StatusPill label={i.status.replaceAll('_', ' ')} tone={statusTone(i.status)} />
                        {i.receipt_status ? <div className="mt-1 text-[10px] text-[var(--color-text-muted)]">receipt: {i.receipt_status}</div> : null}
                      </td>
                      <td className="px-4 py-3 text-xs">
                        {i.tx_hash ? <div className="font-mono break-all">{i.tx_hash}</div> : <div className="text-[var(--color-text-muted)]">No tx hash</div>}
                        <div className="mt-1 text-[var(--color-text-muted)]">confirmations: {i.observed_confirmations ?? 0}/{i.confirmations_required ?? 0}</div>
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--color-text-secondary)]">
                        <div>{i.last_error_safe || '—'}</div>
                        <div className="mt-1 text-[var(--color-text-muted)]">attempts: {i.attempt_count ?? 0}/{i.max_attempts ?? 0}</div>
                        {i.next_retry_at ? <div className="mt-1 text-[var(--color-text-muted)]">next retry: {formatAdminDate(i.next_retry_at)}</div> : null}
                        {localOnly && schemaAvailable && i.status === 'retryable_failed' && !i.tx_hash && (i.attempt_count ?? 0) < (i.max_attempts ?? 5) ? (
                          <form action={requeueRetryableTxIntentAction} className="mt-2">
                            <input type="hidden" name="intentId" value={i.id} />
                            <button type="submit" className="btn-outline btn-sm">Requeue retry</button>
                          </form>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
