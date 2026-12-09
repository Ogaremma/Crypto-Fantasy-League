export default function EntriesLoading() {
  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)] px-4 py-8 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-5xl animate-pulse space-y-6">
        <div className="h-8 w-44 rounded-xl bg-[var(--color-bg-tertiary)]" />
        <div className="h-4 w-80 rounded-lg bg-[var(--color-bg-tertiary)]" />
        <div className="h-32 rounded-2xl bg-[var(--color-bg-secondary)]" />
        <div className="h-32 rounded-2xl bg-[var(--color-bg-secondary)]" />
      </div>
    </div>
  );
}
