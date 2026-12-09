'use client';

import { useRouter } from 'next/navigation';
import { cn } from '@/lib/utils';

export function resolveBackTarget(
  hasInAppHistory: boolean,
  fallbackHref: string
): { useHistoryBack: boolean; targetHref: string } {
  if (hasInAppHistory) {
    return { useHistoryBack: true, targetHref: fallbackHref };
  }
  return { useHistoryBack: false, targetHref: fallbackHref };
}

export function BackButton({
  fallbackHref = '/dashboard',
  label = 'Back',
  className,
}: {
  fallbackHref?: string;
  label?: string;
  className?: string;
}) {
  const router = useRouter();

  const handleClick = () => {
    const hasSameOriginReferrer =
      typeof window !== 'undefined' &&
      window.history.length > 1 &&
      Boolean(document.referrer) &&
      document.referrer.startsWith(window.location.origin);

    const decision = resolveBackTarget(hasSameOriginReferrer, fallbackHref);
    if (decision.useHistoryBack) {
      router.back();
    } else {
      router.push(decision.targetHref);
    }
  };

  return (
    <button
      type="button"
      onClick={handleClick}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-medium text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-bg-secondary)] hover:text-[var(--color-text-primary)]',
        className
      )}
    >
      <svg className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
      </svg>
      <span>{label}</span>
    </button>
  );
}
