import {
  canAccessFinancialAdmin,
  canAccessModeration,
  isAdminRole,
  isSuperAdminRole,
  type AppRole,
} from '@shared/auth/roles';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidAuthenticatedUserId(value: string | null | undefined): boolean {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

export interface AuthorizationDecision {
  allowed: boolean;
  reason: string | null;
}

/**
 * 4-tier role hierarchy policy (`super_admin` > `admin` > `moderator` > `user`):
 * - Users & moderators can never grant or revoke roles.
 * - Nobody can grant themselves privileges or change their own role.
 * - `super_admin`: can promote/demote/revoke any other user to any role (cannot demote last active super_admin).
 * - `admin`: can create/manage/revoke `moderator` and `user` roles for non-admin targets; can grant `admin`
 *   only when explicitly authorized via `allowAdminGrantByAdmin: true`; CANNOT grant/revoke `super_admin`
 *   and CANNOT modify `admin` or `super_admin` accounts.
 */
export function authorizeRoleChange(input: {
  actorId: string;
  actorRole: AppRole;
  targetUserId: string;
  currentTargetRole: AppRole;
  nextRole: AppRole;
  remainingSuperAdmins: number;
  allowAdminGrantByAdmin?: boolean;
}): AuthorizationDecision {
  if (!isAdminRole(input.actorRole)) {
    return { allowed: false, reason: 'Only authorized administrators can change user roles.' };
  }
  if (!isValidAuthenticatedUserId(input.actorId) || !isValidAuthenticatedUserId(input.targetUserId)) {
    return { allowed: false, reason: 'Authenticated user IDs (UUIDs) are required for role changes.' };
  }
  if (input.actorId === input.targetUserId) {
    return { allowed: false, reason: 'Users cannot grant themselves administrative privileges or change their own role.' };
  }
  if (!['user', 'moderator', 'admin', 'super_admin'].includes(input.nextRole)) {
    return { allowed: false, reason: 'Invalid target role.' };
  }

  if (isSuperAdminRole(input.actorRole)) {
    if (
      input.currentTargetRole === 'super_admin' &&
      input.nextRole !== 'super_admin' &&
      input.remainingSuperAdmins <= 1
    ) {
      return { allowed: false, reason: 'At least one super administrator must remain.' };
    }
    return { allowed: true, reason: null };
  }

  // Ordinary admin rules:
  if (input.nextRole === 'super_admin' || input.currentTargetRole === 'super_admin') {
    return { allowed: false, reason: 'Only a super administrator can grant or revoke Super Admin privileges.' };
  }
  if (input.currentTargetRole === 'admin') {
    return { allowed: false, reason: 'Only a super administrator can modify or revoke an Admin account.' };
  }
  if (input.nextRole === 'admin' && input.allowAdminGrantByAdmin !== true) {
    return { allowed: false, reason: 'Only a super administrator can grant Admin roles without explicit delegation.' };
  }

  return { allowed: true, reason: null };
}

export function authorizeModerationAction(input: { actorRole: AppRole }): AuthorizationDecision {
  if (!canAccessModeration(input.actorRole)) {
    return { allowed: false, reason: 'Moderator or administrator privileges are required.' };
  }
  return { allowed: true, reason: null };
}

export function authorizeFinancialAdmin(input: { actorRole: AppRole }): AuthorizationDecision {
  if (!canAccessFinancialAdmin(input.actorRole)) {
    return {
      allowed: false,
      reason: 'Moderators and regular users cannot access treasury, prize, or financial administration.',
    };
  }
  return { allowed: true, reason: null };
}

export interface AuthorizedFpRewardRecord {
  administratorId: string;
  administratorRole: 'admin' | 'super_admin';
  recipientId: string;
  amountFp: number;
  reason: string;
  timestamp: string;
}

/**
 * Authorized FP reward policy:
 * - Requires admin or super_admin role (moderators and users denied).
 * - No finite admin reward balance cap.
 * - Cannot self-award.
 * - Every reward records administrator ID, recipient ID, amount, reason, and timestamp.
 */
export function authorizeFpReward(input: {
  actorId: string;
  actorRole: AppRole;
  recipientId: string;
  amountFp: number;
  reason: string;
  timestamp?: string;
}): { allowed: true; record: AuthorizedFpRewardRecord } | { allowed: false; reason: string } {
  if (!isAdminRole(input.actorRole)) {
    return { allowed: false, reason: 'Only authorized administrators can award Fantasy Points.' };
  }
  if (!isValidAuthenticatedUserId(input.actorId)) {
    return { allowed: false, reason: 'Valid administrator ID is required.' };
  }
  if (!isValidAuthenticatedUserId(input.recipientId)) {
    return { allowed: false, reason: 'Valid recipient user ID is required.' };
  }
  if (input.actorId === input.recipientId) {
    return { allowed: false, reason: 'Administrators cannot award Fantasy Points to themselves.' };
  }
  if (!Number.isInteger(input.amountFp) || input.amountFp <= 0) {
    return { allowed: false, reason: 'FP reward amount must be a positive integer.' };
  }
  const trimmedReason = (input.reason ?? '').trim();
  if (trimmedReason.length < 3 || trimmedReason.length > 300) {
    return { allowed: false, reason: 'FP reward reason must be between 3 and 300 characters.' };
  }

  return {
    allowed: true,
    record: {
      administratorId: input.actorId,
      administratorRole: input.actorRole,
      recipientId: input.recipientId,
      amountFp: input.amountFp,
      reason: trimmedReason,
      timestamp: input.timestamp ?? new Date().toISOString(),
    },
  };
}

export function authorizeUserStatusChange(input: {
  actorId: string;
  actorRole: AppRole;
  targetUserId: string;
  targetRole: AppRole;
}): AuthorizationDecision {
  if (!isAdminRole(input.actorRole)) {
    return { allowed: false, reason: 'Administrator privileges are required.' };
  }
  if (input.actorId === input.targetUserId) {
    return { allowed: false, reason: 'You cannot change your own account status.' };
  }
  if (!isSuperAdminRole(input.actorRole) && isAdminRole(input.targetRole)) {
    return {
      allowed: false,
      reason: 'Only a super administrator can change an administrator account.',
    };
  }
  return { allowed: true, reason: null };
}
