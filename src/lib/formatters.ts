export function safeParseBigInt(value: string | number | bigint | null | undefined): bigint {
  if (typeof value === 'bigint') return value;
  if (value === null || value === undefined) return 0n;
  const raw = String(value).trim();
  if (!raw) return 0n;
  // Direct integer string
  if (/^-?\d+$/.test(raw)) {
    try {
      return BigInt(raw);
    } catch {
      return 0n;
    }
  }
  // Truncate decimal strings (e.g. "0.00" or "10000000.0") or finite numbers safely
  const num = Number(raw);
  if (Number.isFinite(num)) {
    try {
      return BigInt(Math.trunc(num));
    } catch {
      return 0n;
    }
  }
  return 0n;
}

export function formatUSDC(amount: bigint, decimals = 6): string {
  const negative = amount < 0n;
  const abs = negative ? -amount : amount;
  const divisor = 10n ** BigInt(decimals);
  const whole = abs / divisor;
  const fraction = abs % divisor;
  const prefix = negative ? '-' : '';
  if (fraction === 0n) return `${prefix}${whole.toString()}`;
  const fractionStr = fraction.toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${prefix}${whole.toString()}.${fractionStr}`;
}

export function formatTimeRemaining(targetDate: Date | string): string {
  const targetMs = targetDate instanceof Date ? targetDate.getTime() : Date.parse(targetDate);
  if (!Number.isFinite(targetMs)) return '—';
  const diff = targetMs - Date.now();
  if (diff <= 0) return 'Ended';

  const days = Math.floor(diff / (1000 * 60 * 60 * 24));
  const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
  const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));

  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

/**
 * Deterministic UTC timestamp formatter safe for SSR + Client hydration
 * (avoids locale/timezone hydration mismatches between Vercel UTC and user browsers).
 */
export function formatUtcTimestamp(iso: string | Date | null | undefined): string {
  if (!iso) return '—';
  const ms = iso instanceof Date ? iso.getTime() : Date.parse(iso);
  if (!Number.isFinite(ms)) return '—';
  const d = new Date(ms);
  const yyyy = d.getUTCFullYear();
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min} UTC`;
}
