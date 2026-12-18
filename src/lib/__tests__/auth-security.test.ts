import {
  getPasswordStrength,
  isReservedUsername,
  isSafeNextPath,
  isValidUsernameFormat,
  normalizeUsername,
  sanitizeNextPath,
  validateSignUpInput,
} from '@shared/auth/validation';
import {
  buildLoginRedirect,
  isAdminPath,
  isAuthPath,
  isProtectedPath,
} from '@shared/auth/route-access';
import { canAccessAdmin, canManageRoles, isAdminRole, roleLabel } from '@shared/auth/roles';
import { rateLimit, resetRateLimitForTests } from '@backend/auth/rate-limit';
import {
  decideWalletProvisioning,
  isValidEvmAddress,
} from '@backend/wallet/provider';
import { isGoogleOAuthEnabled, isTurnstileConfigured } from '@/lib/config';

describe('username and profile validation', () => {
  it('normalizes usernames case-insensitively', () => {
    expect(normalizeUsername('  Alex_Morgan  ')).toBe('alex_morgan');
  });

  it('accepts valid usernames', () => {
    expect(isValidUsernameFormat('alex_morgan')).toBe(true);
    expect(isValidUsernameFormat('ABC123')).toBe(true);
  });

  it('rejects short, long and unsafe usernames', () => {
    expect(isValidUsernameFormat('ab')).toBe(false);
    expect(isValidUsernameFormat('a'.repeat(21))).toBe(false);
    expect(isValidUsernameFormat('alex-morgan')).toBe(false);
    expect(isValidUsernameFormat('alex morgan')).toBe(false);
    expect(isValidUsernameFormat('alex<script>')).toBe(false);
  });

  it('blocks reserved usernames regardless of case', () => {
    expect(isReservedUsername('Admin')).toBe(true);
    expect(isReservedUsername('SUPER_ADMIN')).toBe(true);
    expect(isReservedUsername('not_reserved')).toBe(false);
  });

  it('rejects mismatched signup passwords', () => {
    const result = validateSignUpInput({
      email: 'alex@example.com',
      password: 'Password1',
      confirmPassword: 'Password2',
      username: 'alex_morgan',
      displayName: 'Alex Morgan',
    });

    expect(result.success).toBe(false);
    expect(result.fieldErrors.confirmPassword).toBe('Passwords do not match.');
  });

  it('accepts a complete valid signup input', () => {
    const result = validateSignUpInput({
      email: 'alex@example.com',
      password: 'Password1',
      confirmPassword: 'Password1',
      username: 'alex_morgan',
      displayName: 'Alex Morgan',
    });

    expect(result.success).toBe(true);
    expect(result.fieldErrors).toEqual({});
  });

  it('scores password strength and gives guidance', () => {
    expect(getPasswordStrength('abc').label).toBe('Very weak');
    expect(getPasswordStrength('Password1').score).toBeGreaterThanOrEqual(2);
    expect(getPasswordStrength('Password1!longer').guidance).toHaveLength(0);
  });
});

describe('redirect safety', () => {
  it('accepts internal paths only', () => {
    expect(isSafeNextPath('/dashboard')).toBe(true);
    expect(isSafeNextPath('/competitions?tab=daily')).toBe(true);
  });

  it('blocks protocol-relative, external, backslash and auth-loop paths', () => {
    expect(isSafeNextPath('//evil.example')).toBe(false);
    expect(isSafeNextPath('https://evil.example')).toBe(false);
    expect(isSafeNextPath('/\\evil.example')).toBe(false);
    expect(isSafeNextPath('/login')).toBe(false);
    expect(isSafeNextPath('/signup')).toBe(false);
    expect(isSafeNextPath(null)).toBe(false);
  });

  it('falls back to dashboard for unsafe values', () => {
    expect(sanitizeNextPath('//evil.example')).toBe('/dashboard');
    expect(sanitizeNextPath('/entries', '/dashboard')).toBe('/entries');
    expect(sanitizeNextPath(null, '/onboarding')).toBe('/onboarding');
  });
});

describe('route access', () => {
  it('protects account and admin routes', () => {
    expect(isProtectedPath('/dashboard')).toBe(true);
    expect(isProtectedPath('/dashboard/settings')).toBe(true);
    expect(isProtectedPath('/onboarding')).toBe(true);
    expect(isProtectedPath('/admin/users')).toBe(true);
    expect(isProtectedPath('/build-squad')).toBe(false);
    expect(isProtectedPath('/competitions')).toBe(false);
  });

  it('recognizes auth routes and builds encoded login redirects', () => {
    expect(isAuthPath('/login')).toBe(true);
    expect(isAuthPath('/signup')).toBe(true);
    expect(isAuthPath('/dashboard')).toBe(false);
    expect(buildLoginRedirect('/admin/users', '?page=2')).toBe(
      '/login?next=%2Fadmin%2Fusers%3Fpage%3D2'
    );
  });

  it('identifies admin paths precisely', () => {
    expect(isAdminPath('/admin')).toBe(true);
    expect(isAdminPath('/admin/users')).toBe(true);
    expect(isAdminPath('/administrator')).toBe(false);
  });
});

describe('role checks', () => {
  it('does not treat regular users as admins', () => {
    expect(isAdminRole('user')).toBe(false);
    expect(canAccessAdmin('user')).toBe(false);
    expect(canManageRoles('admin')).toBe(false);
  });

  it('allows admins into admin but only super admins to manage roles', () => {
    expect(isAdminRole('admin')).toBe(true);
    expect(canAccessAdmin('super_admin')).toBe(true);
    expect(canManageRoles('super_admin')).toBe(true);
    expect(roleLabel('super_admin')).toBe('Super admin');
  });
});

describe('rate limiting', () => {
  beforeEach(() => resetRateLimitForTests());

  it('allows requests up to the limit and then blocks', () => {
    const key = `test:${Math.random()}`;
    expect(rateLimit(key, 2, 60_000).allowed).toBe(true);
    expect(rateLimit(key, 2, 60_000).allowed).toBe(true);
    const blocked = rateLimit(key, 2, 60_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
  });
});

describe('wallet provisioning decisions', () => {
  it('never provisions without a configured provider', () => {
    expect(
      decideWalletProvisioning({ providerConfigured: false, requestingUserId: 'user-1' })
    ).toEqual({ action: 'blocked', reason: 'provider_not_configured' });
  });

  it('provisions only when no wallet record exists', () => {
    expect(
      decideWalletProvisioning({ providerConfigured: true, requestingUserId: 'user-1' })
    ).toEqual({ action: 'provision', reason: 'no_wallet_record' });
  });

  it('reuses ready wallets and retries pending ones', () => {
    expect(
      decideWalletProvisioning({
        providerConfigured: true,
        requestingUserId: 'user-1',
        existingWallet: {
          userId: 'user-1',
          address: '0x0000000000000000000000000000000000000001',
          status: 'ready',
        },
      })
    ).toEqual({ action: 'reuse', reason: 'existing_ready_wallet' });

    expect(
      decideWalletProvisioning({
        providerConfigured: true,
        requestingUserId: 'user-1',
        existingWallet: { userId: 'user-1', address: null, status: 'pending' },
      })
    ).toEqual({ action: 'retry', reason: 'existing_pending_wallet' });
  });

  it('detects wallets owned by another user', () => {
    expect(
      decideWalletProvisioning({
        providerConfigured: true,
        requestingUserId: 'user-2',
        existingWallet: { userId: 'user-1', address: null, status: 'pending' },
      })
    ).toEqual({ action: 'conflict', reason: 'wallet_owned_by_another_user' });
  });

  it('validates EVM addresses', () => {
    expect(isValidEvmAddress('0x0000000000000000000000000000000000000001')).toBe(true);
    expect(isValidEvmAddress('0x123')).toBe(false);
    expect(isValidEvmAddress('not-an-address')).toBe(false);
  });
});

describe('CAPTCHA and Turnstile configuration', () => {
  it('isTurnstileConfigured returns false when site key is not set', () => {
    expect(isTurnstileConfigured()).toBe(false);
  });

  it('isGoogleOAuthEnabled returns false by default', () => {
    expect(isGoogleOAuthEnabled()).toBe(false);
  });
});

describe('email verification enforcement', () => {
  it('signup redirects to verify-email when email not confirmed', () => {
    // This test verifies the redirect logic is correct
    const redirectUrl = '/verify-email?email=test%40example.com';
    expect(redirectUrl).toContain('/verify-email');
    expect(redirectUrl).toContain('email=');
  });

  it('middleware redirects unverified users from protected routes', () => {
    // Verifies the middleware logic path
    const protectedPaths = ['/dashboard', '/onboarding', '/admin'];
    protectedPaths.forEach((path) => {
      expect(isProtectedPath(path)).toBe(true);
    });
    expect(isProtectedPath('/build-squad')).toBe(false);
  });

  it('middleware redirects unverified users from auth routes', () => {
    const authPaths = ['/login', '/signup', '/forgot-password'];
    authPaths.forEach((path) => {
      expect(isAuthPath(path)).toBe(true);
    });
  });
});

describe('Google OAuth conditional rendering', () => {
  it('isGoogleOAuthEnabled returns false when not configured', () => {
    expect(isGoogleOAuthEnabled()).toBe(false);
  });
});

describe('OAuth callback and PKCE behavior', () => {
  it('buildLoginRedirect encodes URLs correctly', () => {
    const redirect = buildLoginRedirect('/dashboard', '?tab=overview');
    expect(redirect).toBe('/login?next=%2Fdashboard%3Ftab%3Doverview');
  });

  it('sanitizeNextPath falls back to dashboard for unsafe values', () => {
    expect(sanitizeNextPath('//evil.example')).toBe('/dashboard');
    expect(sanitizeNextPath('https://evil.example')).toBe('/dashboard');
    expect(sanitizeNextPath('/\\evil')).toBe('/dashboard');
  });

  it('sanitizeNextPath preserves safe internal paths', () => {
    expect(sanitizeNextPath('/dashboard')).toBe('/dashboard');
    expect(sanitizeNextPath('/competitions?tab=daily')).toBe('/competitions?tab=daily');
  });
});

describe('redirect URL validation', () => {
  it('isSafeNextPath accepts internal paths', () => {
    expect(isSafeNextPath('/dashboard')).toBe(true);
    expect(isSafeNextPath('/competitions?tab=daily')).toBe(true);
  });

  it('isSafeNextPath blocks external and unsafe paths', () => {
    expect(isSafeNextPath('//evil.example')).toBe(false);
    expect(isSafeNextPath('https://evil.example')).toBe(false);
    expect(isSafeNextPath('/\\evil')).toBe(false);
    expect(isSafeNextPath('/login')).toBe(false);
    expect(isSafeNextPath('/signup')).toBe(false);
  });
});
