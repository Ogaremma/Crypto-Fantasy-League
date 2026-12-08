export type AppRole = 'user' | 'moderator' | 'admin' | 'super_admin';

export const APP_ROLES: AppRole[] = ['user', 'moderator', 'admin', 'super_admin'];

export const ROLE_HIERARCHY_RANK: Record<AppRole, number> = {
  user: 0,
  moderator: 1,
  admin: 2,
  super_admin: 3,
};

export function isModeratorRole(role: string | null | undefined): role is 'moderator' {
  return role === 'moderator';
}

export function isAdminRole(role: string | null | undefined): role is 'admin' | 'super_admin' {
  return role === 'admin' || role === 'super_admin';
}

export function isSuperAdminRole(role: string | null | undefined): role is 'super_admin' {
  return role === 'super_admin';
}

export function canAccessAdmin(role: string | null | undefined): boolean {
  return isAdminRole(role);
}

export function canAccessModeration(role: string | null | undefined): boolean {
  return role === 'moderator' || role === 'admin' || role === 'super_admin';
}

export function canAccessFinancialAdmin(role: string | null | undefined): boolean {
  return isAdminRole(role);
}

export function canManageRoles(role: string | null | undefined): boolean {
  return isSuperAdminRole(role);
}

export function canManageModerators(role: string | null | undefined): boolean {
  return isAdminRole(role);
}

export function roleLabel(role: string | null | undefined): string {
  switch (role) {
    case 'super_admin':
      return 'Super admin';
    case 'admin':
      return 'Admin';
    case 'moderator':
      return 'Moderator';
    default:
      return 'User';
  }
}
