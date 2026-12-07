import { loadLeaderboard } from '@backend/leaderboard/data';
import LeaderboardClient from './LeaderboardClient';

export const dynamic = 'force-dynamic';

export default async function LeaderboardPage({ searchParams }: { searchParams?: Promise<{ competitionId?: string }> }) {
  const sp = (await searchParams) ?? {};
  const data = await loadLeaderboard(sp.competitionId);
  return <LeaderboardClient data={data} />;
}
