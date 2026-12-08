import { mapSupabaseAuthError } from '@shared/auth/errors';
import { validateSignUpInput } from '@shared/auth/validation';

describe('mapSupabaseAuthError', () => {
  it('maps custom SMTP 535 BadCredentials failure during signup without leaking credentials', () => {
    const mapped = mapSupabaseAuthError(
      {
        code: 'unexpected_failure',
        status: 500,
        message:
          '535 "5.7.8 Username and Password not accepted. For more information, go to https://support.google.com/mail/?p=BadCredentials - gsmtp"',
      },
      'signup'
    );

    expect(mapped.emailDeliveryFailed).toBe(true);
    expect(mapped.message).toContain('verification email');
    expect(mapped.message).toContain('account was not created');
    expect(mapped.message).not.toContain('535');
    expect(mapped.message).not.toContain('gsmtp');
  });

  it('maps generic 500 unexpected_failure during signup as email delivery failure', () => {
    const mapped = mapSupabaseAuthError(
      {
        code: 'unexpected_failure',
        status: 500,
        message: 'Error sending confirmation email',
      },
      'signup'
    );

    expect(mapped.emailDeliveryFailed).toBe(true);
    expect(mapped.message).toContain('verification email');
  });

  it('maps Turnstile double-redemption (timeout-or-duplicate) and captcha_failed clearly', () => {
    const mapped = mapSupabaseAuthError(
      {
        code: 'captcha_failed',
        status: 400,
        message: 'captcha protection: request disallowed (timeout-or-duplicate)',
      },
      'signup'
    );

    expect(mapped.captchaFailed).toBe(true);
    expect(mapped.message).toContain('CAPTCHA');
    expect(mapped.fieldErrors?.captchaToken).toBeDefined();
  });

  it('maps invalid-input-response captcha error even without error code', () => {
    const mapped = mapSupabaseAuthError('captcha protection: request disallowed (invalid-input-response)', 'login');

    expect(mapped.captchaFailed).toBe(true);
    expect(mapped.fieldErrors?.captchaToken).toBeDefined();
  });

  it('maps invalid login, unconfirmed email, rate limits, duplicate accounts, and DB trigger failures', () => {
    expect(mapSupabaseAuthError({ code: 'invalid_credentials', message: 'Invalid login credentials' }, 'login').message).toBe(
      'Invalid email or password.'
    );
    expect(mapSupabaseAuthError({ code: 'email_not_confirmed', message: 'Email not confirmed' }, 'login').message).toBe(
      'Please confirm your email address before signing in.'
    );
    expect(mapSupabaseAuthError({ code: 'over_email_send_rate_limit', status: 429, message: 'rate limit' }, 'signup').message).toBe(
      'Too many attempts. Please wait a moment and try again.'
    );
    expect(mapSupabaseAuthError({ code: 'user_already_exists', message: 'User already registered' }, 'signup').message).toContain(
      'already exists'
    );
    expect(mapSupabaseAuthError({ message: 'Database error saving new user' }, 'signup').message).toContain(
      'finish setting up your account'
    );
  });

  it('falls back safely for unknown errors', () => {
    const mapped = mapSupabaseAuthError({ message: 'Some internal edge failure' }, 'signup');
    expect(mapped.message).toBe('Unable to complete that request. Please try again.');
  });
});

describe('validateSignUpInput normalization', () => {
  it('returns trimmed and lowercased email and trimmed profile fields on success', () => {
    const result = validateSignUpInput({
      email: '  Alex.Morgan@Example.COM  ',
      password: 'Password1!',
      confirmPassword: 'Password1!',
      username: '  alex_morgan  ',
      displayName: '  Alex Morgan  ',
    });

    expect(result.success).toBe(true);
    expect(result.data).toEqual({
      email: 'alex.morgan@example.com',
      password: 'Password1!',
      username: 'alex_morgan',
      displayName: 'Alex Morgan',
    });
  });

  it('returns undefined data when validation fails', () => {
    const result = validateSignUpInput({
      email: 'bad-email',
      password: 'short',
      confirmPassword: 'different',
      username: 'a',
      displayName: 'A',
    });

    expect(result.success).toBe(false);
    expect(result.data).toBeUndefined();
    expect(result.fieldErrors.email).toBeDefined();
    expect(result.fieldErrors.confirmPassword).toBe('Passwords do not match.');
  });
});
