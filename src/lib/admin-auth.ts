import { isAdminRole, isSuperAdminRole, type AppRole } from '@shared/auth/roles';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isValidAuthenticatedUserId(value: string | null | undefined): boolean {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

export interface AuthorizationDecision {
  allowed: boolean;
  reason: string | null;
}

/**
 * Role management policy:
 * - Super-admin privileges are strictly separate from ordinary admin privileges.
 * - Users can never grant themselves administrative privileges or change their own role.
 * - Only an authorized super-admin can grant admin access using an authenticated user ID.
 * - At least one super-admin must always remain.
 */
export function authorizeRoleChange(input: {
  actorId: string;
  actorRole: AppRole;
  targetUserId: string;
  currentTargetRole: AppRole;
  nextRole: AppRole;
  remainingSuperAdmins: number;
}): AuthorizationDecision {
  if (!isSuperAdminRole(input.actorRole)) {
    return { allowed: false, reason: 'Only a super administrator can change user roles.' };
  }
  if (!isValidAuthenticatedUserId(input.actorId) || !isValidAuthenticatedUserId(input.targetUserId)) {
    return { allowed: false, reason: 'Authenticated user IDs (UUIDs) are required for role changes.' };
  }
  if (input.actorId === input.targetUserId) {
    return { allowed: false, reason: 'Users cannot grant themselves administrative privileges or change their own role.' };
  }
  if (!['user', 'admin', 'super_admin'].includes(input.nextRole)) {
    return { allowed: false, reason: 'Invalid target role.' };
  }
  if (
    input.currentTargetRole === 'super_admin' &&
    input.nextRole !== 'super_admin' &&
    input.remainingSuperAdmins <= 1
  ) {
    return { allowed: false, reason: 'At least one super administrator must remain.' };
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
 * - Requires admin or super_admin role.
 * - No finite admin reward balance cap.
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
