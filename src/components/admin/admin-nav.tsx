'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

const LINKS = [
  { href: '/admin', label: 'Overview', exact: true },
  { href: '/admin/competitions', label: 'Competitions' },
  { href: '/admin/users', label: 'Users' },
  { href: '/admin/fp-rewards', label: 'FP rewards' },
  { href: '/admin/wallet-activity', label: 'Wallet activity' },
  { href: '/admin/financials', label: 'Financial activity' },
  { href: '/admin/audit-logs', label: 'Audit logs' },
  { href: '/admin/settings', label: 'Settings' },
];

export function AdminNav() {
  const pathname = usePathname();

  return (
    <nav className="scrollbar-hide flex gap-1 overflow-x-auto pb-1" aria-label="Admin sections">
      {LINKS.map((link) => {
        const active = link.exact ? pathname === link.href : pathname.startsWith(link.href);
        return (
          <Link
            key={link.href}
            href={link.href}
            className={cn(
              'whitespace-nowrap rounded-lg px-3 py-2 text-sm font-medium transition-colors',
              active
                ? 'bg-[var(--color-accent)] text-[var(--color-bg-primary)]'
                : 'text-[var(--color-text-tertiary)] hover:bg-[var(--color-bg-secondary)] hover:text-[var(--color-text-primary)]'
            )}
            aria-current={active ? 'page' : undefined}
          >
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}
