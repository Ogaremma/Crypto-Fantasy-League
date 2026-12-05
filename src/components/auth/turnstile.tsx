"use client";

import { useCallback, useState } from "react";
import { Turnstile } from "@marsidev/react-turnstile";
import { isTurnstileConfigured } from "@/lib/config";

interface TurnstileCaptchaProps {
  onVerify: (_token: string) => void;
  onExpired?: () => void;
  onError?: () => void;
  action?: string;
  className?: string;
}

export function TurnstileCaptcha({
  onVerify,
  onExpired,
  onError,
  action = "auth",
  className,
}: TurnstileCaptchaProps) {
  const isConfigured = typeof window !== "undefined" && isTurnstileConfigured();
  if (!isConfigured) return null;

  return (
    <div className={className} role="group" aria-label="CAPTCHA verification">
      <Turnstile
        siteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY!}
        onSuccess={onVerify}
        onExpire={onExpired}
        onError={onError}
        options={{
          action,
          theme: "auto",
          appearance: "always",
          size: "normal",
          retry: "auto",
          retryInterval: 8000,
        }}
      />
    </div>
  );
}

export function useTurnstile() {
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const isConfigured = typeof window !== "undefined" && isTurnstileConfigured();

  const handleVerify = useCallback((newToken: string) => {
    setToken(newToken);
    setError(null);
  }, []);

  const handleExpired = useCallback(() => {
    setToken(null);
    setError("CAPTCHA expired. Please complete the challenge again.");
  }, []);

  const handleError = useCallback(() => {
    setToken(null);
    setError("CAPTCHA verification failed. Please try again.");
  }, []);

  return {
    token,
    error,
    isConfigured,
    isVerified: !!token,
    handleVerify,
    handleExpired,
    handleError,
  };
}
