export type AppRole = 'user' | 'admin' | 'super_admin';

export const APP_ROLES: AppRole[] = ['user', 'admin', 'super_admin'];

export function isAdminRole(role: string | null | undefined): role is 'admin' | 'super_admin' {
  return role === 'admin' || role === 'super_admin';
}

export function isSuperAdminRole(role: string | null | undefined): role is 'super_admin' {
  return role === 'super_admin';
}

export function canAccessAdmin(role: string | null | undefined): boolean {
  return isAdminRole(role);
}

export function canManageRoles(role: string | null | undefined): boolean {
  return isSuperAdminRole(role);
}

export function roleLabel(role: string | null | undefined): string {
  switch (role) {
    case 'super_admin':
      return 'Super admin';
    case 'admin':
      return 'Admin';
    default:
      return 'User';
  }
}
