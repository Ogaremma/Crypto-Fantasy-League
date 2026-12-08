export type AuthState = {
  status: 'idle' | 'error' | 'success';
  message?: string;
  fieldErrors?: Record<string, string>;
  /** Monotonic token bumped on each server response so clients reset single-use CAPTCHA tokens. */
  attempt?: number;
  resetCaptcha?: boolean;
  /** Cooldown in seconds before another verification code can be requested. */
  resendCooldownSeconds?: number;
};

export const initialAuthState: AuthState = { status: 'idle' };
