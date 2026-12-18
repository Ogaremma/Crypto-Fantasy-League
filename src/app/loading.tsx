export default function HomeLoading() {
  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)] px-4 py-12 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl space-y-8">
        <div className="h-12 w-64 animate-pulse rounded-xl bg-[var(--color-bg-secondary)]" />
        <div className="grid gap-8 lg:grid-cols-2">
          <div className="h-72 animate-pulse rounded-3xl bg-[var(--color-bg-secondary)]" />
          <div className="h-72 animate-pulse rounded-3xl bg-[var(--color-bg-secondary)]" />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-40 animate-pulse rounded-2xl bg-[var(--color-bg-secondary)]" />
          ))}
        </div>
      </div>
    </div>
  );
}
