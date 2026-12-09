'use client';

import Link from 'next/link';

export default function GlobalRouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[var(--color-bg-primary)] p-4">
      <div className="card-glass w-full max-w-md p-6 text-center">
        <h1 className="text-xl font-semibold text-[var(--color-text-primary)]">Something went wrong</h1>
        <p className="mt-2 text-sm leading-relaxed text-[var(--color-text-secondary)]">
          {error?.message || 'An unexpected error occurred while loading this page.'}
        </p>
        <div className="mt-5 flex flex-wrap justify-center gap-3">
          <button type="button" onClick={() => reset()} className="btn-primary">
            Try again
          </button>
          <Link href="/dashboard" className="btn-outline">
            Go to Dashboard
          </Link>
        </div>
      </div>
    </div>
  );
}
