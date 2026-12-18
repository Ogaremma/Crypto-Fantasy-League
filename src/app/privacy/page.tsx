import { AppHeader } from '@/components/app-header';
import { BackButton } from '@/components/back-button';

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <AppHeader />
      <main className="py-8 sm:pb-16">
        <div className="mx-auto max-w-3xl space-y-6 px-4 sm:px-6 lg:px-8">
          <BackButton fallbackHref="/" label="Back" />
          <div>
            <h1 className="page-title">Privacy Policy</h1>
            <p className="page-subtitle">How account, squad, and testnet wallet information is handled</p>
          </div>
          <div className="card-glass space-y-4 p-6 text-sm leading-relaxed text-[var(--color-text-secondary)]">
            <p>
              Authentication and account data are managed through Supabase Auth. Your email address is private and is never exposed on public profiles, leaderboards, or competition participant lists.
            </p>
            <p>
              Publicly visible information is limited to your chosen <code>@username</code>, display name, competition participation counts, public leaderboard scores, and locked squads after blind-draft competition lock.
            </p>
            <p>
              Guest squad builder selections are stored only in your browser storage until you register and save them to your account. No private keys or seed phrases are ever stored in the browser or application database.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}
