import { loadLeaderboard } from '@backend/leaderboard/data';
import LeaderboardClient from './LeaderboardClient';

export const dynamic = 'force-dynamic';

export default async function LeaderboardPage({ searchParams }: { searchParams?: { competitionId?: string } }) {
  const data = await loadLeaderboard(searchParams?.competitionId);
  return <LeaderboardClient data={data} />;
}
