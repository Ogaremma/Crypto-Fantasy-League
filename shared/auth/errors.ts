export type AuthErrorContext = 'signup' | 'login' | 'reset' | 'resend' | 'verify-otp' | 'generic';

export type SupabaseAuthErrorLike = {
  message?: string | null;
  code?: string | null;
  status?: number | null;
};

export type MappedAuthError = {
  message: string;
  captchaFailed?: boolean;
  emailDeliveryFailed?: boolean;
  otpExpired?: boolean;
  otpInvalid?: boolean;
  fieldErrors?: Record<string, string>;
};

const SMTP_ERROR_PATTERNS = [
  'error sending confirmation',
  'error sending recovery',
  'error sending magic',
  'error sending email',
  '535',
  'badcredentials',
  'username and password not accepted',
  'smtp',
  'gsmtp',
  'dial tcp',
  'email provider',
  'mailer',
];

const CAPTCHA_ERROR_PATTERNS = [
  'captcha',
  'timeout-or-duplicate',
  'invalid-input-response',
  'missing-input-response',
  'turnstile',
];

export function mapSupabaseAuthError(
  error: SupabaseAuthErrorLike | string | null | undefined,
  context: AuthErrorContext = 'generic'
): MappedAuthError {
  const rawMessage = typeof error === 'string' ? error : error?.message ?? '';
  const code = typeof error === 'string' ? '' : (error?.code ?? '').toLowerCase();
  const status = typeof error === 'string' ? undefined : error?.status ?? undefined;
  const normalized = rawMessage.toLowerCase();

  if (
    code === 'captcha_failed' ||
    CAPTCHA_ERROR_PATTERNS.some((pattern) => normalized.includes(pattern))
  ) {
    return {
      message: 'CAPTCHA verification expired or failed. Please complete the challenge again.',
      captchaFailed: true,
      fieldErrors: { captchaToken: 'Please complete the CAPTCHA challenge again.' },
    };
  }

  if (context === 'verify-otp') {
    if (
      normalized.includes('already used') ||
      normalized.includes('already been used') ||
      normalized.includes('already confirmed') ||
      normalized.includes('already verified')
    ) {
      return {
        message:
          'This verification code has already been used. Try logging in or request a new 6-digit code.',
        otpInvalid: true,
        fieldErrors: { token: 'This code has already been used.' },
      };
    }

    if (normalized.includes('expired') && normalized.includes('invalid')) {
      return {
        message:
          'That verification code is incorrect, expired, or has already been used. Check the 6 digits or request a new code.',
        otpExpired: true,
        otpInvalid: true,
        fieldErrors: { token: 'Incorrect or expired 6-digit code.' },
      };
    }

    if (code === 'otp_expired' || normalized.includes('expired')) {
      return {
        message: 'This verification code has expired. Request a new 6-digit code below.',
        otpExpired: true,
        fieldErrors: { token: 'Code expired. Request a new one.' },
      };
    }

    if (
      code === 'invalid_otp' ||
      code === 'otp_disabled' ||
      normalized.includes('invalid') ||
      normalized.includes('token') ||
      normalized.includes('otp')
    ) {
      return {
        message: 'That verification code is incorrect. Check the 6 digits and try again.',
        otpInvalid: true,
        fieldErrors: { token: 'Incorrect 6-digit code.' },
      };
    }
  }

  if (
    SMTP_ERROR_PATTERNS.some((pattern) => normalized.includes(pattern)) ||
    (code === 'unexpected_failure' &&
      status === 500 &&
      (context === 'signup' || context === 'reset' || context === 'resend'))
  ) {
    return {
      message:
        context === 'signup'
          ? 'We could not send your verification email right now, so your account was not created. Please try again shortly.'
          : 'We could not send the email right now. Please try again shortly.',
      emailDeliveryFailed: true,
    };
  }

  if (
    code === 'invalid_credentials' ||
    normalized.includes('invalid login') ||
    normalized.includes('invalid credentials')
  ) {
    return { message: 'Invalid email or password.' };
  }

  if (code === 'email_not_confirmed' || normalized.includes('email not confirmed')) {
    return { message: 'Please confirm your email address before signing in.' };
  }

  if (
    code === 'over_email_send_rate_limit' ||
    code === 'over_request_rate_limit' ||
    status === 429 ||
    normalized.includes('rate') ||
    normalized.includes('too many')
  ) {
    return { message: 'Too many attempts. Please wait a moment and try again.' };
  }

  if (
    code === 'email_address_invalid' ||
    normalized.includes('unable to validate email') ||
    normalized.includes('invalid email')
  ) {
    return {
      message: 'Enter a valid email address.',
      fieldErrors: { email: 'Enter a valid email address.' },
    };
  }

  if (code === 'weak_password' || normalized.includes('password')) {
    return { message: 'Password does not meet the requirements.' };
  }

  if (code === 'signup_disabled' || normalized.includes('signups not allowed')) {
    return { message: 'New account registrations are currently paused.' };
  }

  if (
    code === 'user_already_exists' ||
    normalized.includes('user already registered') ||
    normalized.includes('already been registered')
  ) {
    return {
      message: 'An account with this email already exists. Try logging in or resetting your password.',
    };
  }

  if (normalized.includes('database error saving new user')) {
    return {
      message: 'We could not finish setting up your account. Please try again.',
    };
  }

  return { message: 'Unable to complete that request. Please try again.' };
}
