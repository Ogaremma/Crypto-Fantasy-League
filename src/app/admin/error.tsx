'use client';

import Link from 'next/link';

export default function AdminError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="card-glass mx-auto my-8 max-w-lg p-6 text-center">
      <h1 className="text-lg font-semibold text-[var(--color-text-primary)]">Admin view error</h1>
      <p className="mt-2 text-sm text-[var(--color-text-secondary)]">
        {error?.message || 'An error occurred while loading this admin section.'}
      </p>
      <div className="mt-4 flex justify-center gap-3">
        <button type="button" onClick={() => reset()} className="btn-primary btn-sm">
          Retry
        </button>
        <Link href="/admin" className="btn-outline btn-sm">
          Admin Overview
        </Link>
      </div>
    </div>
  );
}
