import fs from 'fs';
import path from 'path';
import {
  authorizeFinancialAdmin,
  authorizeFpReward,
  authorizeModerationAction,
  authorizeRoleChange,
  authorizeUserStatusChange,
} from '../admin-auth';
import {
  APP_ROLES,
  canAccessAdmin,
  canAccessFinancialAdmin,
  canAccessModeration,
  canManageModerators,
  canManageRoles,
  roleLabel,
} from '@shared/auth/roles';

const SUPER_1 = '899067cc-69f8-4ab8-9918-6cb2ba001e70';
const SUPER_2 = '5fa023fb-b7e8-4063-af45-ce9d871a38d4';
const ADMIN_1 = '11111111-1111-4111-8111-111111111111';
const MOD_1 = '22222222-2222-4222-8222-222222222222';
const USER_1 = '33333333-3333-4333-8333-333333333333';

const roleMigration = fs.readFileSync(
  path.join(process.cwd(), 'supabase/migrations/20261209000000_role_hierarchy_and_super_admins.sql'),
  'utf8'
);

describe('4-Tier Role Hierarchy & Security Controls', () => {
  it('defines all 4 required roles with accurate helper gates', () => {
    expect(APP_ROLES).toEqual(['user', 'moderator', 'admin', 'super_admin']);
    expect(roleLabel('moderator')).toBe('Moderator');

    expect(canAccessAdmin('super_admin')).toBe(true);
    expect(canAccessAdmin('admin')).toBe(true);
    expect(canAccessAdmin('moderator')).toBe(false);
    expect(canAccessAdmin('user')).toBe(false);

    expect(canAccessModeration('super_admin')).toBe(true);
    expect(canAccessModeration('admin')).toBe(true);
    expect(canAccessModeration('moderator')).toBe(true);
    expect(canAccessModeration('user')).toBe(false);

    expect(canAccessFinancialAdmin('super_admin')).toBe(true);
    expect(canAccessFinancialAdmin('admin')).toBe(true);
    expect(canAccessFinancialAdmin('moderator')).toBe(false);
    expect(canAccessFinancialAdmin('user')).toBe(false);

    expect(canManageRoles('super_admin')).toBe(true);
    expect(canManageRoles('admin')).toBe(false);
    expect(canManageModerators('admin')).toBe(true);
    expect(canManageModerators('moderator')).toBe(false);
  });

  it('Super Admin can promote, demote, and revoke admins and moderators while protecting the last super_admin', () => {
    expect(
      authorizeRoleChange({
        actorId: SUPER_1,
        actorRole: 'super_admin',
        targetUserId: USER_1,
        currentTargetRole: 'user',
        nextRole: 'moderator',
        remainingSuperAdmins: 2,
      }).allowed
    ).toBe(true);

    expect(
      authorizeRoleChange({
        actorId: SUPER_1,
        actorRole: 'super_admin',
        targetUserId: MOD_1,
        currentTargetRole: 'moderator',
        nextRole: 'admin',
        remainingSuperAdmins: 2,
      }).allowed
    ).toBe(true);

    // Founding Super Admin CANNOT be demoted even by the other Founding Super Admin
    expect(
      authorizeRoleChange({
        actorId: SUPER_1,
        actorRole: 'super_admin',
        targetUserId: SUPER_2,
        currentTargetRole: 'super_admin',
        nextRole: 'admin',
        remainingSuperAdmins: 2,
      }).allowed
    ).toBe(false);

    // Founding Super Admin CAN appoint and revoke a non-founding Super Admin
    expect(
      authorizeRoleChange({
        actorId: SUPER_1,
        actorRole: 'super_admin',
        targetUserId: USER_1,
        currentTargetRole: 'super_admin',
        nextRole: 'admin',
        remainingSuperAdmins: 3,
      }).allowed
    ).toBe(true);

    // Last super_admin cannot be demoted
    expect(
      authorizeRoleChange({
        actorId: SUPER_1,
        actorRole: 'super_admin',
        targetUserId: USER_1,
        currentTargetRole: 'super_admin',
        nextRole: 'admin',
        remainingSuperAdmins: 1,
      }).allowed
    ).toBe(false);
  });

  it('Admin can create/revoke moderators, cannot grant/revoke super_admin, and cannot demote other admins', () => {
    expect(
      authorizeRoleChange({
        actorId: ADMIN_1,
        actorRole: 'admin',
        targetUserId: USER_1,
        currentTargetRole: 'user',
        nextRole: 'moderator',
        remainingSuperAdmins: 2,
      }).allowed
    ).toBe(true);

    expect(
      authorizeRoleChange({
        actorId: ADMIN_1,
        actorRole: 'admin',
        targetUserId: MOD_1,
        currentTargetRole: 'moderator',
        nextRole: 'user',
        remainingSuperAdmins: 2,
      }).allowed
    ).toBe(true);

    // Delegated admin grant allowed only when explicitly authorized
    expect(
      authorizeRoleChange({
        actorId: ADMIN_1,
        actorRole: 'admin',
        targetUserId: USER_1,
        currentTargetRole: 'user',
        nextRole: 'admin',
        remainingSuperAdmins: 2,
        allowAdminGrantByAdmin: true,
      }).allowed
    ).toBe(true);

    // Blocked from granting super_admin
    expect(
      authorizeRoleChange({
        actorId: ADMIN_1,
        actorRole: 'admin',
        targetUserId: USER_1,
        currentTargetRole: 'user',
        nextRole: 'super_admin',
        remainingSuperAdmins: 2,
        allowAdminGrantByAdmin: true,
      }).allowed
    ).toBe(false);

    // Blocked from modifying super_admin or another admin
    expect(
      authorizeRoleChange({
        actorId: ADMIN_1,
        actorRole: 'admin',
        targetUserId: SUPER_1,
        currentTargetRole: 'super_admin',
        nextRole: 'user',
        remainingSuperAdmins: 2,
      }).allowed
    ).toBe(false);

    expect(
      authorizeRoleChange({
        actorId: ADMIN_1,
        actorRole: 'admin',
        targetUserId: USER_1,
        currentTargetRole: 'admin',
        nextRole: 'user',
        remainingSuperAdmins: 2,
      }).allowed
    ).toBe(false);
  });

  it('Moderator can moderate community content, but is blocked from financials, FP rewards, status admin, and role grants', () => {
    expect(authorizeModerationAction({ actorRole: 'moderator' }).allowed).toBe(true);
    expect(authorizeFinancialAdmin({ actorRole: 'moderator' }).allowed).toBe(false);
    expect(
      authorizeFpReward({
        actorId: MOD_1,
        actorRole: 'moderator',
        recipientId: USER_1,
        amountFp: 100,
        reason: 'Moderator attempt',
      }).allowed
    ).toBe(false);
    expect(
      authorizeRoleChange({
        actorId: MOD_1,
        actorRole: 'moderator',
        targetUserId: USER_1,
        currentTargetRole: 'user',
        nextRole: 'moderator',
        remainingSuperAdmins: 2,
      }).allowed
    ).toBe(false);
    expect(
      authorizeUserStatusChange({
        actorId: MOD_1,
        actorRole: 'moderator',
        targetUserId: USER_1,
        targetRole: 'user',
      }).allowed
    ).toBe(false);
  });

  it('prevents self-promotion and self-role changes for all roles', () => {
    for (const role of APP_ROLES) {
      expect(
        authorizeRoleChange({
          actorId: USER_1,
          actorRole: role,
          targetUserId: USER_1,
          currentTargetRole: role,
          nextRole: 'super_admin',
          remainingSuperAdmins: 2,
          allowAdminGrantByAdmin: true,
        }).allowed
      ).toBe(false);
    }
  });

  it('additive migration enforces concurrency locking, service_role isolation, audit logging, and initial Super Admin UUIDs', () => {
    expect(roleMigration).toContain("ALTER TYPE public.app_role ADD VALUE IF NOT EXISTS 'moderator';");
    expect(roleMigration).toContain("pg_advisory_xact_lock(hashtext('role_change:global'))");
    expect(roleMigration).toContain('FOR UPDATE;');
    expect(roleMigration).toContain('INSERT INTO public.admin_audit_logs');
    expect(roleMigration).toContain('REVOKE ALL ON FUNCTION public.manage_user_role(UUID, UUID, public.app_role, TEXT, BOOLEAN) FROM PUBLIC, anon, authenticated;');
    expect(roleMigration).toContain('899067cc-69f8-4ab8-9918-6cb2ba001e70');
    expect(roleMigration).toContain('5fa023fb-b7e8-4063-af45-ce9d871a38d4');
  });
});
