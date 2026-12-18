import Link from 'next/link';
import { getAdminUsers, getRoleChangeAuditLogs } from '@backend/admin/data';
import { updateUserStatusAction } from '@backend/admin/actions';
import { requireAdminProfile } from '@backend/auth/guards';
import { isFoundingSuperAdmin, roleLabel, type AppRole } from '@shared/auth/roles';
import {
  AdminEmptyState,
  AdminNotice,
  AdminPageHeader,
  AdminServiceNotice,
  StatusPill,
  formatAdminDate,
  shortenIdentifier,
} from '@/components/admin/admin-ui';
import { RoleChangeControl } from './RoleChangeControl';
import { BackButton } from '@/components/back-button';

function buildQuery({
  search,
  page,
}: {
  search?: string;
  page?: number;
}): string {
  const params = new URLSearchParams();
  if (search) params.set('search', search);
  if (page && page > 1) params.set('page', String(page));
  const query = params.toString();
  return query ? `?${query}` : '';
}

export default async function AdminUsersPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string; search?: string; message?: string; tone?: string }>;
}) {
  const { profile: actor } = await requireAdminProfile();
  const sp = await searchParams;
  const requestedPage = Number(sp.page ?? '1');
  const page = Number.isInteger(requestedPage) && requestedPage > 0 ? requestedPage : 1;
  const search = (sp.search ?? '').slice(0, 40);
  const [{ users, total, pageSize, error }, { logs: roleLogs }] = await Promise.all([
    getAdminUsers({ page, search }),
    getRoleChangeAuditLogs(),
  ]);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-6">
      <BackButton fallbackHref="/admin" label="Back to Admin" />
      <AdminPageHeader
        title="Users & roles"
        description="Review account state and manage roles. Email addresses remain private and are not displayed. Every privileged change is written to the audit log."
      />

      <AdminNotice message={sp.message} tone={sp.tone} />

      {error ? <AdminServiceNotice error={error} /> : null}

      <section className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <form method="get" className="flex w-full max-w-md flex-wrap items-center gap-2 sm:flex-nowrap">
          <label htmlFor="user-search" className="sr-only">
            Search users
          </label>
          <input
            id="user-search"
            name="search"
            defaultValue={search}
            placeholder="Search username or display name"
            className="input min-w-0 flex-1"
          />
          <button type="submit" className="btn-outline shrink-0">
            Search
          </button>
          {search ? (
            <Link href="/admin/users" className="btn-ghost shrink-0">
              Clear
            </Link>
          ) : null}
        </form>
        <p className="text-sm text-[var(--color-text-tertiary)]">
          {total} account{total === 1 ? '' : 's'} · page {Math.min(page, totalPages)} of {totalPages}
        </p>
      </section>

      {!error && users.length === 0 ? (
        <AdminEmptyState
          title="No accounts found"
          description={
            search
              ? 'No account matches that search. Clear the search or try a different username.'
              : 'Accounts appear here after users sign up through Supabase Auth.'
          }
        />
      ) : null}

      {users.length > 0 ? (
        <div className="table-shell overflow-x-auto">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead className="border-b border-[var(--color-border)] bg-[var(--color-bg-secondary)] text-xs uppercase tracking-wide text-[var(--color-text-muted)]">
              <tr>
                <th className="px-4 py-3 font-medium">Account</th>
                <th className="px-4 py-3 font-medium">Role</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Activity</th>
                <th className="px-4 py-3 font-medium">Joined</th>
                <th className="px-4 py-3 text-right font-medium">Controls</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--color-border)]">
              {users.map((user) => {
                const isSelf = user.id === actor.id;
                const targetIsFounder = isFoundingSuperAdmin(user.id);
                const actorIsFounder = isFoundingSuperAdmin(actor.id);
                const canChangeRole =
                  !isSelf &&
                  !targetIsFounder &&
                  (actorIsFounder ||
                    ((actor.role === 'admin' || actor.role === 'super_admin') &&
                      (user.role === 'user' || user.role === 'moderator')));
                const canChangeStatus =
                  !isSelf &&
                  !targetIsFounder &&
                  (actorIsFounder ||
                    (user.role !== 'admin' && user.role !== 'super_admin'));

                return (
                  <tr key={user.id} className="align-middle">
                    <td className="px-4 py-4">
                      <p className="font-semibold">
                        {user.display_name || user.username || 'Unnamed account'}
                      </p>
                      <p className="mt-1 text-xs text-[var(--color-text-tertiary)]">
                        {user.username ? `@${user.username}` : 'No username set'}
                      </p>
                    </td>
                    <td className="px-4 py-4">
                      <StatusPill
                        label={roleLabel(user.role)}
                        tone={user.role === 'super_admin' ? 'primary' : user.role === 'admin' ? 'warning' : 'neutral'}
                      />
                    </td>
                    <td className="px-4 py-4">
                      <StatusPill
                        label={user.status}
                        tone={
                          user.status === 'active'
                            ? 'success'
                            : user.status === 'suspended'
                              ? 'warning'
                              : 'danger'
                        }
                      />
                    </td>
                    <td className="px-4 py-4 text-xs text-[var(--color-text-tertiary)]">
                      <p>{user.competitions_entered} entered</p>
                      <p>{user.competitions_won} won</p>
                      <p>{user.onboarding_completed ? 'Onboarded' : 'Onboarding incomplete'}</p>
                    </td>
                    <td className="px-4 py-4 text-xs text-[var(--color-text-tertiary)]">
                      {formatAdminDate(user.created_at)}
                    </td>
                    <td className="px-4 py-4">
                      <div className="flex flex-col items-end gap-2">
                        {isSelf ? (
                          <span className="text-xs text-[var(--color-text-muted)]">Current account</span>
                        ) : null}

                        {canChangeRole ? (
                          <RoleChangeControl
                            userId={user.id}
                            username={user.username}
                            currentRole={user.role as AppRole}
                            actorRole={actor.role as AppRole}
                            actorIsFoundingSuperAdmin={isFoundingSuperAdmin(actor.id)}
                          />
                        ) : null}

                        {canChangeStatus && user.status !== 'deleted' ? (
                          <form action={updateUserStatusAction}>
                            <input type="hidden" name="userId" value={user.id} />
                            <input
                              type="hidden"
                              name="status"
                              value={user.status === 'active' ? 'suspended' : 'active'}
                            />
                            <button
                              type="submit"
                              className={user.status === 'active' ? 'btn-destructive btn-sm' : 'btn-success btn-sm'}
                            >
                              {user.status === 'active' ? 'Suspend' : 'Reactivate'}
                            </button>
                          </form>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}

      {totalPages > 1 ? (
        <nav className="flex items-center justify-between" aria-label="User pagination">
          <Link
            href={`/admin/users${buildQuery({ search, page: Math.max(1, page - 1) })}`}
            className={page <= 1 ? 'btn-outline pointer-events-none opacity-50' : 'btn-outline'}
            aria-disabled={page <= 1}
          >
            Previous
          </Link>
          <span className="text-sm text-[var(--color-text-tertiary)]">
            Page {Math.min(page, totalPages)} of {totalPages}
          </span>
          <Link
            href={`/admin/users${buildQuery({ search, page: Math.min(totalPages, page + 1) })}`}
            className={page >= totalPages ? 'btn-outline pointer-events-none opacity-50' : 'btn-outline'}
            aria-disabled={page >= totalPages}
          >
            Next
          </Link>
        </nav>
      ) : null}

      <section className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-5 text-sm text-[var(--color-text-tertiary)]">
        <h2 className="font-semibold text-[var(--color-text-primary)]">Role hierarchy &amp; controls</h2>
        <p className="mt-2 leading-relaxed">
          <strong>Super Admins</strong> manage all roles (super admin, admin, moderator, user).{' '}
          <strong>Admins</strong> can assign or revoke moderator roles and suspend non-admin users,
          but cannot grant or revoke Super Admin privileges or modify Admin accounts.{' '}
          <strong>Moderators</strong> cannot access role management or financial administration.
          Every role change requires a reason and is written atomically to the audit log.
        </p>
      </section>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="section-title">Recent role-change audit history</h2>
          <Link href="/admin/audit-logs" className="text-xs text-[var(--color-accent)] hover:underline">
            View all audit logs →
          </Link>
        </div>
        {roleLogs.length === 0 ? (
          <AdminEmptyState
            title="No role changes recorded yet"
            description="Role grants, promotions, demotions, and revocations appear here automatically."
          />
        ) : (
          <div className="table-shell overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead className="border-b border-[var(--color-border)] bg-[var(--color-bg-secondary)] uppercase tracking-wide text-[var(--color-text-muted)]">
                <tr>
                  <th className="px-4 py-3 font-medium">When</th>
                  <th className="px-4 py-3 font-medium">Action</th>
                  <th className="px-4 py-3 font-medium">Actor</th>
                  <th className="px-4 py-3 font-medium">Target</th>
                  <th className="px-4 py-3 font-medium">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {roleLogs.map((log) => {
                  const details = (log.details ?? {}) as Record<string, unknown>;
                  return (
                    <tr key={log.id}>
                      <td className="px-4 py-3 text-[var(--color-text-secondary)]">
                        {formatAdminDate(log.created_at)}
                      </td>
                      <td className="px-4 py-3 font-mono text-[var(--color-text-primary)]">{log.action}</td>
                      <td className="px-4 py-3 font-mono text-[var(--color-text-secondary)]">
                        {log.actor_id ? shortenIdentifier(log.actor_id, 4) : 'bootstrap'} ({roleLabel(log.actor_role)})
                      </td>
                      <td className="px-4 py-3 font-mono text-[var(--color-text-secondary)]">
                        {log.target_id ? shortenIdentifier(log.target_id, 4) : '—'}
                      </td>
                      <td className="px-4 py-3 text-[var(--color-text-secondary)]">
                        {details.previous && details.next
                          ? `${String(details.previous)} → ${String(details.next)}`
                          : details.role
                            ? `role=${String(details.role)}`
                            : '—'}
                        {details.reason ? ` · ${String(details.reason)}` : ''}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
