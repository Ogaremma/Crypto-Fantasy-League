"use client";

import { useCallback, useEffect, useRef, useState, type MutableRefObject } from "react";
import { Turnstile, type TurnstileInstance } from "@marsidev/react-turnstile";
import { isTurnstileConfigured } from "@/lib/config";
import { cn } from "@/lib/utils";

interface TurnstileCaptchaProps {
  onVerify: (_token: string) => void;
  onExpired?: () => void;
  onError?: () => void;
  widgetRef?: MutableRefObject<TurnstileInstance | undefined>;
  action?: string;
  className?: string;
}

export function TurnstileCaptcha({
  onVerify,
  onExpired,
  onError,
  widgetRef,
  action = "auth",
  className,
}: TurnstileCaptchaProps) {
  const [mounted, setMounted] = useState(false);
  const configured = isTurnstileConfigured();

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!configured) return null;

  return (
    <div
      className={cn("min-h-[65px] w-full max-w-full overflow-x-auto", className)}
      role="group"
      aria-label="CAPTCHA verification"
    >
      {mounted ? (
        <Turnstile
          ref={widgetRef}
          siteKey={process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY!}
          onSuccess={onVerify}
          onExpire={onExpired}
          onError={onError}
          options={{
            action,
            theme: "auto",
            appearance: "always",
            size: "flexible",
            retry: "auto",
            retryInterval: 8000,
          }}
        />
      ) : null}
    </div>
  );
}

export function useTurnstile() {
  const [error, setError] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const widgetRef = useRef<TurnstileInstance | undefined>(undefined);
  const isConfigured = isTurnstileConfigured();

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

  const reset = useCallback(() => {
    setToken(null);
    setError(null);
    try {
      widgetRef.current?.reset();
    } catch {
      // Widget may still be mounting; clearing token forces a fresh verification.
    }
  }, []);

  return {
    token,
    error,
    isConfigured,
    isVerified: !!token,
    widgetRef,
    handleVerify,
    handleExpired,
    handleError,
    reset,
  };
}
