export default function WalletLoading() {
  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)] px-4 py-8 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-5xl animate-pulse space-y-6">
        <div className="h-9 w-56 rounded-xl bg-[var(--color-bg-tertiary)]" />
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="h-28 rounded-2xl bg-[var(--color-bg-secondary)]" />
          <div className="h-28 rounded-2xl bg-[var(--color-bg-secondary)]" />
        </div>
        <div className="h-64 rounded-2xl bg-[var(--color-bg-secondary)]" />
      </div>
    </div>
  );
}
