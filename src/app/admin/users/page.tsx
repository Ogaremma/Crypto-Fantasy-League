import Link from 'next/link';
import { getAdminUsers } from '@backend/admin/data';
import { updateUserRoleAction, updateUserStatusAction } from '@backend/admin/actions';
import { requireAdminProfile } from '@backend/auth/guards';
import { APP_ROLES, roleLabel } from '@shared/auth/roles';
import {
  AdminEmptyState,
  AdminNotice,
  AdminPageHeader,
  AdminServiceNotice,
  StatusPill,
  formatAdminDate,
  shortenIdentifier,
} from '@/components/admin/admin-ui';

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
  const { users, total, pageSize, error } = await getAdminUsers({ page, search });
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const isSuperAdmin = actor.role === 'super_admin';

  return (
    <div className="space-y-8">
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
                const canChangeRole =
                  isSuperAdmin &&
                  !isSelf &&
                  (user.role !== 'super_admin' || user.id !== actor.id);
                const canChangeStatus =
                  !isSelf &&
                  (actor.role === 'super_admin' ||
                    (user.role !== 'admin' && user.role !== 'super_admin'));

                return (
                  <tr key={user.id} className="align-middle">
                    <td className="px-4 py-4">
                      <p className="font-semibold">
                        {user.display_name || user.username || 'Unnamed account'}
                      </p>
                      <p className="mt-1 text-xs text-[var(--color-text-tertiary)]">
                        {user.username ? `@${user.username}` : 'No username'} ·{' '}
                        <span className="font-mono">{shortenIdentifier(user.id, 4)}</span>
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
                          <form action={updateUserRoleAction} className="flex items-center gap-2">
                            <input type="hidden" name="userId" value={user.id} />
                            <select
                              name="role"
                              defaultValue={user.role}
                              className="input w-36 px-2 py-1.5 text-xs"
                              aria-label={`Role for ${user.username ?? user.id}`}
                            >
                              {APP_ROLES.map((role) => (
                                <option key={role} value={role}>
                                  {roleLabel(role)}
                                </option>
                              ))}
                            </select>
                            <button type="submit" className="btn-outline btn-sm">
                              Save
                            </button>
                          </form>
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
        <h2 className="font-semibold text-[var(--color-text-primary)]">Role controls</h2>
        <p className="mt-2 leading-relaxed">
          Only super administrators can change roles. Administrators can suspend regular users.
          Self-demotion and self-suspension are blocked. Permanent deletion must be performed in the
          Supabase dashboard.
        </p>
      </section>
    </div>
  );
}
