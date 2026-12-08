import type { ReactNode } from 'react';

export function AdminPageHeader({
  eyebrow = 'Admin',
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="min-w-0">
        <p className="section-label">{eyebrow}</p>
        <h1 className="mt-2 text-2xl font-semibold leading-tight tracking-tight sm:text-3xl">{title}</h1>
        <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[var(--color-text-tertiary)]">
          {description}
        </p>
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export function AdminNotice({
  message,
  tone = 'success',
}: {
  message?: string;
  tone?: string;
}) {
  if (!message) return null;

  return (
    <div
      role="status"
      className={
        tone === 'error'
          ? 'rounded-xl border border-[var(--color-negative-border)] bg-[var(--color-negative-bg)] px-4 py-3 text-sm text-[var(--color-negative)]'
          : 'rounded-xl border border-[var(--color-positive-border)] bg-[var(--color-positive-bg)] px-4 py-3 text-sm text-[var(--color-positive)]'
      }
    >
      {message}
    </div>
  );
}

export function AdminServiceNotice({ error }: { error: string }) {
  return (
    <div className="rounded-2xl border border-[var(--color-warning-border)] bg-[var(--color-warning-bg)] p-5 text-sm text-[var(--color-warning)]">
      <p className="font-semibold">Operational data unavailable.</p>
      <p className="mt-1 leading-relaxed">{error}</p>
    </div>
  );
}

export function AdminEmptyState({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-[var(--color-border-strong)] p-10 text-center">
      <p className="font-semibold">{title}</p>
      <p className="mx-auto mt-2 max-w-xl text-sm leading-relaxed text-[var(--color-text-tertiary)]">
        {description}
      </p>
    </div>
  );
}

export function StatusPill({
  label,
  tone = 'neutral',
}: {
  label: string;
  tone?: 'success' | 'warning' | 'danger' | 'neutral' | 'primary';
}) {
  const className =
    tone === 'success'
      ? 'badge-success'
      : tone === 'warning'
        ? 'badge-warning'
        : tone === 'danger'
          ? 'badge-destructive'
          : tone === 'primary'
            ? 'badge-primary'
            : 'badge-neutral';

  return <span className={className}>{label}</span>;
}

export function formatAdminDate(value: string | null | undefined): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date);
}

export function formatUsdcBaseUnits(value: string): string {
  try {
    const units = BigInt(value);
    const whole = units / 1_000_000n;
    const fraction = (units % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
    return `${whole.toLocaleString()}${fraction ? `.${fraction}` : ''}`;
  } catch {
    return '0';
  }
}

export function shortenIdentifier(value: string | null | undefined, visible = 6): string {
  if (!value) return '—';
  if (value.length <= visible * 2 + 3) return value;
  return `${value.slice(0, visible)}...${value.slice(-visible)}`;
}
