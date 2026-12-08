import type { Metadata } from 'next';
import Link from 'next/link';
import { AccountNav } from '@/components/account-nav';
import { AdminNav } from '@/components/admin/admin-nav';
import { ThemeToggleCompact } from '@/components/theme-toggle';
import { requireAdminProfile } from '@backend/auth/guards';
import { roleLabel } from '@shared/auth/roles';

export const metadata: Metadata = {
  title: 'Admin | Crypto Fantasy League',
  robots: { index: false, follow: false },
};

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const { profile } = await requireAdminProfile();

  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)] text-[var(--color-text-primary)]">
      <header className="sticky top-0 z-40 border-b border-[var(--color-border)] bg-[var(--color-bg-primary)]/90 backdrop-blur">
        <div className="container-main">
          <div className="flex h-16 items-center justify-between gap-3">
            <Link href="/" className="flex min-w-0 items-center gap-2.5 sm:gap-3">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--color-accent)] text-sm font-bold text-[var(--color-bg-primary)]">
                C
              </span>
              <span className="truncate font-bold tracking-tight">CFL Admin</span>
            </Link>
            <div className="flex shrink-0 items-center gap-2">
              <span className="badge-neutral hidden sm:inline-flex">{roleLabel(profile.role)}</span>
              <ThemeToggleCompact />
              <AccountNav compact />
            </div>
          </div>
          <div className="pb-3">
            <AdminNav />
          </div>
        </div>
      </header>

      <main className="container-main py-6 sm:py-8">{children}</main>
    </div>
  );
}
