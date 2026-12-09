export const PROTECTED_PATH_PREFIXES = [
  '/dashboard',
  '/build-squad',
  '/entries',
  '/wallet',
  '/settings',
  '/onboarding',
  '/admin',
  '/mfa-challenge',
] as const;

export const AUTH_PATH_PREFIXES = ['/login', '/signup', '/forgot-password'] as const;

export function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PATH_PREFIXES.some((prefix) => matchesPrefix(pathname, prefix));
}

export function isAuthPath(pathname: string): boolean {
  return AUTH_PATH_PREFIXES.some((prefix) => matchesPrefix(pathname, prefix));
}

export function isAdminPath(pathname: string): boolean {
  return matchesPrefix(pathname, '/admin');
}

export function buildLoginRedirect(pathname: string, search = ''): string {
  const next = `${pathname}${search}`;
  return `/login?next=${encodeURIComponent(next)}`;
}
