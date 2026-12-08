import { redirect } from 'next/navigation';
import { isSupabaseConfigured } from '@/lib/config';
import { loadEntriesForCurrentUser } from '@backend/entries/data';
import { EntriesClient } from './EntriesClient';

export const dynamic = 'force-dynamic';

export default async function EntriesPage() {
  if (!isSupabaseConfigured()) {
    return (
      <div className="min-h-screen bg-[var(--color-bg-primary)] p-6 text-[var(--color-negative)]">
        Supabase is not configured. Competition entries are unavailable.
      </div>
    );
  }

  const result = await loadEntriesForCurrentUser();
  if (!result.userId) {
    redirect('/login?next=/entries');
  }

  return <EntriesClient entries={result.entries} error={result.error} />;
}
