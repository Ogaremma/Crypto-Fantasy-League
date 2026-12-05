import { getAdminAuditLogs } from '@backend/admin/data';
import {
  AdminEmptyState,
  AdminPageHeader,
  AdminServiceNotice,
  StatusPill,
  formatAdminDate,
  shortenIdentifier,
} from '@/components/admin/admin-ui';

export default async function AdminAuditLogsPage() {
  const { logs, error } = await getAdminAuditLogs();

  return (
    <div className="space-y-8">
      <AdminPageHeader
        title="Audit logs"
        description="Every privileged administrative action is recorded with its actor, target and details. Audit records are read-only in this interface."
      />

      {error ? <AdminServiceNotice error={error} /> : null}

      {!error && logs.length === 0 ? (
        <AdminEmptyState
          title="No audit events yet"
          description="Publishing a competition, changing a role or suspending an account creates an audit entry."
        />
      ) : null}

      {logs.length > 0 ? (
        <div className="table-shell overflow-x-auto">
          <table className="w-full min-w-[920px] text-left text-sm">
            <thead className="border-b border-[var(--color-border)] bg-[var(--color-bg-secondary)] text-xs uppercase tracking-wide text-[var(--color-text-muted)]">
              <tr>
                <th className="px-4 py-3 font-medium">When</th>
                <th className="px-4 py-3 font-medium">Actor</th>
                <th className="px-4 py-3 font-medium">Action</th>
                <th className="px-4 py-3 font-medium">Target</th>
                <th className="px-4 py-3 font-medium">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-border)]">
              {logs.map((log) => (
                <tr key={log.id} className="align-top">
                  <td className="whitespace-nowrap px-4 py-4 text-xs text-[var(--color-text-tertiary)]">
                    {formatAdminDate(log.created_at)}
                  </td>
                  <td className="px-4 py-4">
                    <p className="font-mono text-xs">{shortenIdentifier(log.actor_id, 5)}</p>
                    <div className="mt-1">
                      <StatusPill label={log.actor_role ?? 'system'} tone="neutral" />
                    </div>
                  </td>
                  <td className="px-4 py-4 font-mono text-xs">{log.action}</td>
                  <td className="px-4 py-4 text-xs text-[var(--color-text-tertiary)]">
                    <p>{log.target_type ?? '—'}</p>
                    <p className="mt-1 font-mono">{shortenIdentifier(log.target_id, 5)}</p>
                  </td>
                  <td className="max-w-md px-4 py-4">
                    <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-[var(--color-text-tertiary)]">
                      {JSON.stringify(log.details, null, 2)}
                    </pre>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <p className="text-xs leading-relaxed text-[var(--color-text-muted)]">
        Audit logs are retained in Supabase and protected by RLS. They are never writable from the
        browser.
      </p>
    </div>
  );
}
