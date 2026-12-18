'use client';

import { useState } from 'react';
import { APP_ROLES, roleLabel, type AppRole } from '@shared/auth/roles';
import { updateUserRoleAction } from '@backend/admin/actions';

export function RoleChangeControl({
  userId,
  username,
  currentRole,
  actorRole,
  actorIsFoundingSuperAdmin = false,
}: {
  userId: string;
  username: string | null;
  currentRole: AppRole;
  actorRole: AppRole;
  actorIsFoundingSuperAdmin?: boolean;
}) {
  // Matches server-side authorizeRoleChange & DB manage_user_role: only Founding Super Admins can grant admin/super_admin.
  const canAssignAdminRoles = actorRole === 'super_admin' && actorIsFoundingSuperAdmin;
  const allowedRoles: AppRole[] = canAssignAdminRoles ? APP_ROLES : ['user', 'moderator'];
  const [selectedRole, setSelectedRole] = useState<AppRole>(currentRole);
  const [reason, setReason] = useState('');
  const [confirming, setConfirming] = useState(false);

  const isSensitive = selectedRole === 'admin' || selectedRole === 'super_admin';
  const changed = selectedRole !== currentRole;

  if (!confirming) {
    return (
      <div className="flex flex-wrap items-center justify-end gap-2">
        <select
          value={selectedRole}
          onChange={(e) => setSelectedRole(e.target.value as AppRole)}
          className="input w-36 px-2 py-1.5 text-xs"
          aria-label={`Role for ${username ?? userId}`}
        >
          {allowedRoles.map((role) => (
            <option key={role} value={role}>
              {roleLabel(role)}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={!changed}
          onClick={() => setConfirming(true)}
          className="btn-outline btn-sm disabled:cursor-not-allowed disabled:opacity-50"
        >
          Change
        </button>
      </div>
    );
  }

  return (
    <form
      action={updateUserRoleAction}
      className="flex w-72 flex-col gap-2 rounded-xl border border-[var(--color-warning)] bg-[var(--color-warning-bg)] p-3 text-left"
    >
      <input type="hidden" name="userId" value={userId} />
      <input type="hidden" name="role" value={selectedRole} />
      <input type="hidden" name="confirmed" value="true" />
      <p className="text-xs font-semibold text-[var(--color-text-primary)]">
        Confirm role change: {roleLabel(currentRole)} → {roleLabel(selectedRole)}
      </p>
      {isSensitive ? (
        <p className="text-[11px] text-[var(--color-warning)]">
          Sensitive privilege grant. This action is logged permanently.
        </p>
      ) : null}
      <input
        type="text"
        name="reason"
        required
        minLength={3}
        maxLength={300}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Reason for role change (required)"
        className="input px-2 py-1.5 text-xs"
      />
      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={() => {
            setConfirming(false);
            setSelectedRole(currentRole);
            setReason('');
          }}
          className="btn-ghost btn-sm"
        >
          Cancel
        </button>
        <button type="submit" className="btn-primary btn-sm">
          Confirm
        </button>
      </div>
    </form>
  );
}
