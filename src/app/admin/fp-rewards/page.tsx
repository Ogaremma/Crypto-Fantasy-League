import { requireAdminProfile } from '@backend/auth/guards';
import { isAdminDataConfigured } from '@backend/admin/data';
import { AdminPageHeader, AdminServiceNotice } from '@/components/admin/admin-ui';
import { AdminFpRewardsClient } from './AdminFpRewardsClient';

export const dynamic = 'force-dynamic';

export default async function AdminFpRewardsPage() {
  const { profile } = await requireAdminProfile();
  const configured = isAdminDataConfigured();

  return (
    <div className="space-y-8">
      <AdminPageHeader
        title="FP Rewards"
        description="Award Fantasy Points (FP) to authenticated users by UUID. FP is strictly separate from Performance Points and USDC. Every award is recorded in the append-only FP ledger and admin audit log."
      />

      {!configured ? (
        <AdminServiceNotice error="SUPABASE_SERVICE_ROLE_KEY is required for admin FP rewards." />
      ) : (
        <AdminFpRewardsClient actorId={profile.id} />
      )}
    </div>
  );
}
