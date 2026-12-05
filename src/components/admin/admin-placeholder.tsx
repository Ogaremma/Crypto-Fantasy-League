import Link from 'next/link';

export function AdminPlaceholder({
  eyebrow,
  title,
  description,
  items,
  note,
}: {
  eyebrow: string;
  title: string;
  description: string;
  items: Array<{ label: string; value: string }>;
  note?: string;
}) {
  return (
    <div className="space-y-8">
      <section>
        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[var(--color-text-muted)]">
          {eyebrow}
        </p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight">{title}</h1>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[var(--color-text-tertiary)]">
          {description}
        </p>
      </section>

      <section className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold">Foundation status</h2>
          <span className="badge-warning">Placeholder</span>
        </div>
        <dl className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => (
            <div key={item.label} className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-primary)] p-4">
              <dt className="text-xs font-medium uppercase tracking-wide text-[var(--color-text-muted)]">
                {item.label}
              </dt>
              <dd className="mt-2 text-sm font-medium">{item.value}</dd>
            </div>
          ))}
        </dl>
        {note ? (
          <p className="mt-5 rounded-xl bg-[var(--color-bg-primary)] p-4 text-sm leading-relaxed text-[var(--color-text-tertiary)]">
            {note}
          </p>
        ) : null}
      </section>

      <Link href="/admin" className="btn-outline">
        Back to overview
      </Link>
    </div>
  );
}
