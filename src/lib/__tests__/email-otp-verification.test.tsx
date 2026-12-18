import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { resetRateLimitForTests } from '@backend/auth/rate-limit';
import { maskEmailAddress } from '@shared/auth/validation';
import { mapSupabaseAuthError } from '@shared/auth/errors';

const mockRedirect = jest.fn((url: string) => {
  const err = new Error(`NEXT_REDIRECT:${url}`);
  (err as Error & { digest?: string }).digest = `NEXT_REDIRECT;replace;${url}`;
  throw err;
});

const mockHeaders = jest.fn(async () => new Headers({ 'x-forwarded-for': '203.0.113.10', host: 'crypto-fantasy-league-ten.vercel.app', 'x-forwarded-proto': 'https' }));

const mockSignUp = jest.fn();
const mockVerifyOtp = jest.fn();
const mockResend = jest.fn();
const mockSignInWithPassword = jest.fn();
const mockSignInWithOtp = jest.fn();
const mockGetUser = jest.fn();
const mockSignOut = jest.fn();
const mockGetAal = jest.fn();
const mockProfileMaybeSingle = jest.fn();

const mockSupabaseClient = {
  auth: {
    signUp: mockSignUp,
    verifyOtp: mockVerifyOtp,
    resend: mockResend,
    signInWithPassword: mockSignInWithPassword,
    signInWithOtp: mockSignInWithOtp,
    getUser: mockGetUser,
    signOut: mockSignOut,
    mfa: {
      getAuthenticatorAssuranceLevel: mockGetAal,
    },
  },
  from: jest.fn(() => ({
    select: jest.fn(() => ({
      eq: jest.fn(() => ({
        maybeSingle: mockProfileMaybeSingle,
      })),
    })),
  })),
};

let mockTurnstileConfigured = false;
let mockTurnstileSecret: string | undefined = undefined;

jest.mock('next/navigation', () => ({
  redirect: (url: string) => mockRedirect(url),
}));

jest.mock('next/headers', () => ({
  headers: () => mockHeaders(),
}));

jest.mock('@backend/supabase/server', () => ({
  getSupabaseServerClient: jest.fn(async () => mockSupabaseClient),
}));

jest.mock('../config', () => ({
  env: { NEXT_PUBLIC_APP_URL: 'https://crypto-fantasy-league-ten.vercel.app' },
  isSupabaseConfigured: () => true,
  isTurnstileConfigured: () => mockTurnstileConfigured,
  getTurnstileSecretKey: () => mockTurnstileSecret,
}));

const mockResetWidget = jest.fn();
let mockUseFormStateReturns: Array<[Record<string, unknown>, jest.Mock]> = [];
let mockUseFormStateCallIndex = 0;

jest.mock('react-dom', () => {
  const actual = jest.requireActual('react-dom');
  return {
    ...actual,
    useFormState: (action: unknown, initial: unknown) => {
      if (mockUseFormStateReturns.length > 0) {
        const entry = mockUseFormStateReturns[mockUseFormStateCallIndex % mockUseFormStateReturns.length];
        mockUseFormStateCallIndex += 1;
        return entry;
      }
      return [initial, action];
    },
    useFormStatus: () => ({ pending: false }),
  };
});

jest.mock('@marsidev/react-turnstile', () => {
  const ReactMod = jest.requireActual('react');
  return {
    Turnstile: ReactMod.forwardRef(function MockTurnstile(
      props: { onSuccess?: (_token: string) => void },
      ref: React.Ref<{ reset: () => void }>
    ) {
      ReactMod.useImperativeHandle(ref, () => ({
        reset: mockResetWidget,
      }));
      return ReactMod.createElement(
        'button',
        {
          type: 'button',
          'data-testid': 'mock-turnstile',
          onClick: () => props.onSuccess?.('mock-turnstile-token'),
        },
        'Solve Turnstile'
      );
    }),
  };
});

import {
  resendVerificationAction,
  signInAction,
  signUpAction,
  verifyEmailOtpAction,
} from '@/app/(auth)/actions';
import { VerifyEmailForm } from '@/components/auth/verify-email-form';

function makeFormData(entries: Record<string, string>): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(entries)) {
    fd.set(k, v);
  }
  return fd;
}

describe('Six-digit email OTP verification flow', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    resetRateLimitForTests();
    mockTurnstileConfigured = false;
    mockTurnstileSecret = undefined;
    mockUseFormStateReturns = [];
    mockUseFormStateCallIndex = 0;
    jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('masks email addresses cleanly without exposing the full local part', () => {
    expect(maskEmailAddress('alex.morgan@example.com')).toBe('al***n@example.com');
    expect(maskEmailAddress('ab@gmail.com')).toBe('a***@gmail.com');
    expect(maskEmailAddress('x@gmail.com')).toBe('*@gmail.com');
    expect(maskEmailAddress('not-an-email')).toBe('');
  });

  it('completes signup and then verifies the 6-digit OTP to establish session and redirect to dashboard when onboarded', async () => {
    mockTurnstileConfigured = true;
    mockSignUp.mockResolvedValueOnce({
      data: {
        user: {
          id: 'user-1',
          email: 'player@example.com',
          email_confirmed_at: null,
          identities: [{ id: 'id-1' }],
        },
      },
      error: null,
    });

    await expect(
      signUpAction(
        { status: 'idle' },
        makeFormData({
          displayName: 'Alex Morgan',
          username: 'alex_morgan',
          email: '  Player@Example.com  ',
          password: 'Password1!',
          confirmPassword: 'Password1!',
          captchaToken: 'cf-signup-token',
        })
      )
    ).rejects.toThrow('NEXT_REDIRECT:/verify-email?email=player%40example.com');

    expect(mockSignUp).toHaveBeenCalledWith({
      email: 'player@example.com',
      password: 'Password1!',
      options: {
        captchaToken: 'cf-signup-token',
        data: {
          username: 'alex_morgan',
          display_name: 'Alex Morgan',
        },
      },
    });

    mockVerifyOtp.mockResolvedValueOnce({
      data: {
        user: {
          id: 'user-1',
          email: 'player@example.com',
          email_confirmed_at: '2026-12-08T12:00:00Z',
        },
        session: { access_token: 'session-tok' },
      },
      error: null,
    });
    mockProfileMaybeSingle.mockResolvedValueOnce({
      data: { status: 'active', onboarding_completed: true, username: 'alex_morgan' },
    });

    await expect(
      verifyEmailOtpAction(
        { status: 'idle' },
        makeFormData({
          email: 'player@example.com',
          token: '123456',
        })
      )
    ).rejects.toThrow('NEXT_REDIRECT:/dashboard');

    expect(mockVerifyOtp).toHaveBeenCalledWith({
      email: 'player@example.com',
      token: '123456',
      type: 'email',
    });
  });

  it('preserves a safe next path through signup and email verification', async () => {
    const nextPath = '/competitions?tab=open';

    mockSignUp.mockResolvedValueOnce({
      data: {
        user: {
          id: 'user-next',
          email: 'next@example.com',
          email_confirmed_at: null,
          identities: [{ id: 'id-next' }],
        },
      },
      error: null,
    });

    await expect(
      signUpAction(
        { status: 'idle' },
        makeFormData({
          displayName: 'Next Player',
          username: 'next_player',
          email: 'next@example.com',
          password: 'Password1!',
          confirmPassword: 'Password1!',
          next: nextPath,
        })
      )
    ).rejects.toThrow(
      `NEXT_REDIRECT:/verify-email?email=next%40example.com&next=${encodeURIComponent(nextPath)}`
    );

    mockVerifyOtp.mockResolvedValueOnce({
      data: {
        user: {
          id: 'user-next',
          email: 'next@example.com',
          email_confirmed_at: '2026-12-08T12:00:00Z',
        },
      },
      error: null,
    });
    mockProfileMaybeSingle.mockResolvedValueOnce({
      data: { status: 'active', onboarding_completed: true, username: 'next_player' },
    });

    await expect(
      verifyEmailOtpAction(
        { status: 'idle' },
        makeFormData({
          email: 'next@example.com',
          token: '123456',
          next: nextPath,
        })
      )
    ).rejects.toThrow(`NEXT_REDIRECT:${nextPath}`);
  });

  it('redirects to /onboarding after OTP verification when onboarding is incomplete', async () => {
    mockVerifyOtp.mockResolvedValueOnce({
      data: {
        user: {
          id: 'user-2',
          email: 'newbie@example.com',
          email_confirmed_at: '2026-12-08T12:00:00Z',
        },
      },
      error: null,
    });
    mockProfileMaybeSingle.mockResolvedValueOnce({
      data: { status: 'active', onboarding_completed: false, username: null },
    });

    await expect(
      verifyEmailOtpAction(
        { status: 'idle' },
        makeFormData({
          email: 'newbie@example.com',
          token: '654321',
        })
      )
    ).rejects.toThrow('NEXT_REDIRECT:/onboarding');
  });

  it('rejects incorrect OTP codes with a clear message and never logs the code', async () => {
    mockVerifyOtp.mockResolvedValueOnce({
      data: { user: null, session: null },
      error: { code: 'invalid_otp', status: 400, message: 'Invalid OTP token' },
    });

    const result = await verifyEmailOtpAction(
      { status: 'idle' },
      makeFormData({
        email: 'player@example.com',
        token: '999999',
      })
    );

    expect(result.status).toBe('error');
    expect(result.message).toMatch(/incorrect/i);
    expect(result.fieldErrors?.token).toBeDefined();
    expect(mockRedirect).not.toHaveBeenCalled();
    expect(JSON.stringify((console.error as jest.Mock).mock.calls)).not.toContain('999999');
  });

  it('rejects expired OTP codes with an expiry message', async () => {
    mockVerifyOtp.mockResolvedValueOnce({
      data: { user: null, session: null },
      error: { code: 'otp_expired', status: 403, message: 'Token has expired' },
    });

    const result = await verifyEmailOtpAction(
      { status: 'idle' },
      makeFormData({
        email: 'player@example.com',
        token: '111222',
      })
    );

    expect(result.status).toBe('error');
    expect(result.message).toMatch(/expired/i);
    expect(result.fieldErrors?.token).toMatch(/expired/i);
  });

  it('maps Supabase combined expired-or-invalid and already-used OTP errors cleanly', () => {
    const combined = mapSupabaseAuthError(
      { code: 'otp_expired', status: 403, message: 'Token has expired or is invalid' },
      'verify-otp'
    );
    expect(combined.otpExpired).toBe(true);
    expect(combined.otpInvalid).toBe(true);
    expect(combined.message).toMatch(/incorrect, expired, or has already been used/i);

    const used = mapSupabaseAuthError(
      { status: 400, message: 'Token has already been used' },
      'verify-otp'
    );
    expect(used.message).toMatch(/already been used/i);
  });

  it('resends signup OTP via native Supabase resend with Turnstile, resets captcha, and enforces 60s cooldown', async () => {
    mockTurnstileConfigured = true;
    mockResend.mockResolvedValueOnce({ data: {}, error: null });

    const missingCaptcha = await resendVerificationAction(
      { status: 'idle' },
      makeFormData({ email: 'player@example.com', captchaToken: '' })
    );
    expect(missingCaptcha.status).toBe('error');
    expect(missingCaptcha.resetCaptcha).toBe(true);
    expect(mockResend).not.toHaveBeenCalled();

    const first = await resendVerificationAction(
      { status: 'idle' },
      makeFormData({ email: 'player@example.com', captchaToken: 'cf-resend-token-1' })
    );
    expect(first.status).toBe('success');
    expect(first.resetCaptcha).toBe(true);
    expect(first.resendCooldownSeconds).toBe(60);
    expect(mockResend).toHaveBeenCalledWith({
      type: 'signup',
      email: 'player@example.com',
      options: { captchaToken: 'cf-resend-token-1' },
    });

    // Immediate second resend for same email must be blocked by server cooldown.
    const second = await resendVerificationAction(
      { status: 'idle' },
      makeFormData({ email: 'player@example.com', captchaToken: 'cf-resend-token-2' })
    );
    expect(second.status).toBe('error');
    expect(second.resetCaptcha).toBe(true);
    expect(second.resendCooldownSeconds).toBeGreaterThan(0);
    expect(mockResend).toHaveBeenCalledTimes(1);
  });

  it('preserves password-based login and never falls back to passwordless OTP login', async () => {
    const emptyPassword = await signInAction(
      { status: 'idle' },
      makeFormData({ email: 'player@example.com', password: '' })
    );
    expect(emptyPassword.status).toBe('error');
    expect(emptyPassword.message).toBe('Invalid email or password.');
    expect(mockSignInWithPassword).not.toHaveBeenCalled();
    expect(mockSignInWithOtp).not.toHaveBeenCalled();

    mockSignInWithPassword.mockResolvedValueOnce({
      data: { user: { id: 'user-1', email: 'player@example.com' } },
      error: null,
    });
    mockGetAal.mockResolvedValueOnce({ data: { currentLevel: 'aal1', nextLevel: 'aal1' } });
    mockProfileMaybeSingle.mockResolvedValueOnce({
      data: { status: 'active', onboarding_completed: true, username: 'alex_morgan' },
    });

    await expect(
      signInAction(
        { status: 'idle' },
        makeFormData({ email: 'player@example.com', password: 'Password1!' })
      )
    ).rejects.toThrow('NEXT_REDIRECT:/dashboard');

    expect(mockSignInWithPassword).toHaveBeenCalledTimes(1);
    expect(mockSignInWithOtp).not.toHaveBeenCalled();
  });

  it('renders 6 OTP boxes with masked email, supports paste/backspace/auto-focus, and resets Turnstile after failed resend', () => {
    mockTurnstileConfigured = true;
    mockUseFormStateReturns = [
      [{ status: 'idle' }, jest.fn()],
      [{ status: 'idle' }, jest.fn()],
    ];

    const { rerender, unmount } = render(<VerifyEmailForm email="alex.morgan@example.com" />);

    expect(screen.getByText('al***n@example.com')).toBeInTheDocument();

    const boxes = Array.from({ length: 6 }, (_, i) =>
      screen.getByLabelText(`Verification digit ${i + 1} of 6`) as HTMLInputElement
    );

    // Typing digit 1 advances focus to digit 2.
    fireEvent.change(boxes[0], { target: { value: '4' } });
    expect(boxes[0].value).toBe('4');
    expect(document.activeElement).toBe(boxes[1]);

    // Backspace on empty digit 2 moves back and clears digit 1.
    fireEvent.keyDown(boxes[1], { key: 'Backspace' });
    expect(boxes[0].value).toBe('');
    expect(document.activeElement).toBe(boxes[0]);

    // Pasting all 6 digits fills all 6 boxes and enables submit.
    fireEvent.paste(boxes[0], {
      clipboardData: { getData: () => '987 654' },
    });
    expect(boxes.map((b) => b.value).join('')).toBe('987654');
    expect(screen.getByRole('button', { name: /verify email/i })).not.toBeDisabled();

    // Resend button shows active countdown initially.
    expect(screen.getByRole('button', { name: /resend code in 60s/i })).toBeDisabled();

    // Simulate a failed resend server response -> Turnstile widget must reset for the next retry.
    mockUseFormStateCallIndex = 0;
    mockUseFormStateReturns = [
      [{ status: 'idle' }, jest.fn()],
      [{ status: 'error', message: 'CAPTCHA verification failed.', attempt: 101, resetCaptcha: true }, jest.fn()],
    ];
    rerender(<VerifyEmailForm email="alex.morgan@example.com" />);

    expect(screen.getByText('CAPTCHA verification failed.')).toBeInTheDocument();
    expect(mockResetWidget).toHaveBeenCalledTimes(1);

    unmount();
  });
});
