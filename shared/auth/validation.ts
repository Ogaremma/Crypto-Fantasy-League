import { z } from 'zod';

export const USERNAME_MIN_LENGTH = 3;
export const USERNAME_MAX_LENGTH = 20;
export const DISPLAY_NAME_MIN_LENGTH = 2;
export const DISPLAY_NAME_MAX_LENGTH = 40;
export const PASSWORD_MIN_LENGTH = 8;
export const EMAIL_OTP_LENGTH = 6;

const RESERVED_USERNAMES = new Set([
  'admin',
  'administrator',
  'superadmin',
  'super_admin',
  'root',
  'system',
  'support',
  'help',
  'security',
  'staff',
  'official',
  'moderator',
  'owner',
  'api',
  'auth',
  'login',
  'logout',
  'signup',
  'signin',
  'register',
  'dashboard',
  'settings',
  'profile',
  'profiles',
  'competitions',
  'competition',
  'leaderboard',
  'squad',
  'squads',
  'entries',
  'wallet',
  'wallets',
  'billing',
  'payments',
  'cfl',
  'cryptofantasyleague',
  'me',
  'you',
  'null',
  'undefined',
]);

export const USERNAME_PATTERN = /^[A-Za-z0-9_]+$/;

export function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

export function isReservedUsername(username: string): boolean {
  return RESERVED_USERNAMES.has(normalizeUsername(username));
}

export function isValidUsernameFormat(username: string): boolean {
  const trimmed = username.trim();
  return (
    trimmed.length >= USERNAME_MIN_LENGTH &&
    trimmed.length <= USERNAME_MAX_LENGTH &&
    USERNAME_PATTERN.test(trimmed)
  );
}

export const usernameSchema = z
  .string()
  .trim()
  .min(USERNAME_MIN_LENGTH, `Username must be at least ${USERNAME_MIN_LENGTH} characters.`)
  .max(USERNAME_MAX_LENGTH, `Username must be at most ${USERNAME_MAX_LENGTH} characters.`)
  .regex(USERNAME_PATTERN, 'Username may only contain letters, numbers and underscores.')
  .refine((value) => !isReservedUsername(value), 'That username is reserved.');

export const displayNameSchema = z
  .string()
  .trim()
  .min(DISPLAY_NAME_MIN_LENGTH, `Display name must be at least ${DISPLAY_NAME_MIN_LENGTH} characters.`)
  .max(DISPLAY_NAME_MAX_LENGTH, `Display name must be at most ${DISPLAY_NAME_MAX_LENGTH} characters.`)
  .refine((value) => !/[<>]/.test(value), 'Display name contains invalid characters.');

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('Enter a valid email address.')
  .max(254, 'Email address is too long.');

export const emailOtpSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, `Enter the ${EMAIL_OTP_LENGTH}-digit verification code.`);

/**
 * Masks an email address for UI display while keeping the domain readable
 * (e.g. `alex.morgan@example.com` -> `al***n@example.com`).
 */
export function maskEmailAddress(email: string | null | undefined): string {
  if (!email) return '';
  const trimmed = email.trim().toLowerCase();
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 0 || atIndex === trimmed.length - 1) return '';
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  if (local.length <= 1) return `*@${domain}`;
  if (local.length <= 3) return `${local[0]}***@${domain}`;
  return `${local.slice(0, 2)}***${local.slice(-1)}@${domain}`;
}

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`)
  .max(128, 'Password must be at most 128 characters.')
  .refine((value) => /[A-Za-z]/.test(value), 'Password must include at least one letter.')
  .refine((value) => /[0-9]/.test(value), 'Password must include at least one number.');

export type PasswordStrength = {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Very weak' | 'Weak' | 'Fair' | 'Good' | 'Strong';
  guidance: string[];
};

export function getPasswordStrength(password: string): PasswordStrength {
  const guidance: string[] = [];
  let score = 0;

  if (password.length >= PASSWORD_MIN_LENGTH) score += 1;
  else guidance.push(`Use at least ${PASSWORD_MIN_LENGTH} characters`);

  if (/[a-z]/.test(password) && /[A-Z]/.test(password)) score += 1;
  else guidance.push('Mix upper and lower case letters');

  if (/[0-9]/.test(password)) score += 1;
  else guidance.push('Add at least one number');

  if (/[^A-Za-z0-9]/.test(password)) score += 1;
  else guidance.push('Add a symbol for extra strength');

  if (password.length >= 12) score += 1;

  const clamped = Math.min(score, 4) as 0 | 1 | 2 | 3 | 4;
  const labels: PasswordStrength['label'][] = [
    'Very weak',
    'Weak',
    'Fair',
    'Good',
    'Strong',
  ];

  return { score: clamped, label: labels[clamped], guidance };
}

export function isSafeNextPath(next: string | null | undefined): next is string {
  if (!next) return false;
  if (!next.startsWith('/')) return false;
  if (next.startsWith('//')) return false;
  if (next.includes('\\')) return false;
  return !next.startsWith('/login') && !next.startsWith('/signup');
}

export function sanitizeNextPath(next: string | null | undefined, fallback = '/dashboard'): string {
  return isSafeNextPath(next) ? next : fallback;
}

export type SignUpInput = {
  email: string;
  password: string;
  confirmPassword: string;
  username: string;
  displayName: string;
};

export function validateSignUpInput(input: SignUpInput) {
  const fieldErrors: Record<string, string> = {};
  const result = z
    .object({
      email: emailSchema,
      password: passwordSchema,
      username: usernameSchema,
      displayName: displayNameSchema,
    })
    .safeParse(input);

  if (!result.success) {
    for (const issue of result.error.issues) {
      const key = issue.path[0];
      if (typeof key === 'string' && !fieldErrors[key]) {
        fieldErrors[key] = issue.message;
      }
    }
  }

  if (input.password !== input.confirmPassword) {
    fieldErrors.confirmPassword = 'Passwords do not match.';
  }

  const success = Object.keys(fieldErrors).length === 0 && result.success;

  return {
    success,
    fieldErrors,
    data: success ? result.data : undefined,
  };
}
