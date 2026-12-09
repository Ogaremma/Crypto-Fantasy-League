export default function AdminLoading() {
  return (
    <div className="animate-pulse space-y-6 py-4">
      <div className="h-8 w-48 rounded-xl bg-[var(--color-bg-tertiary)]" />
      <div className="h-40 rounded-2xl bg-[var(--color-bg-secondary)]" />
      <div className="h-64 rounded-2xl bg-[var(--color-bg-secondary)]" />
    </div>
  );
}
