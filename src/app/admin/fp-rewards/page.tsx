import { requireAdminProfile } from '@backend/auth/guards';
import { isAdminDataConfigured } from '@backend/admin/data';
import { AdminPageHeader, AdminServiceNotice } from '@/components/admin/admin-ui';
import { BackButton } from '@/components/back-button';
import { AdminFpRewardsClient } from './AdminFpRewardsClient';

export const dynamic = 'force-dynamic';

export default async function AdminFpRewardsPage() {
  await requireAdminProfile();
  const configured = isAdminDataConfigured();

  return (
    <div className="space-y-6">
      <BackButton fallbackHref="/admin" label="Back to Admin" />
      <AdminPageHeader
        title="FP Rewards"
        description="Award Fantasy Points (FP) to authenticated users by username. FP is strictly separate from Performance Points and USDC. Every award is recorded in the append-only FP ledger and admin audit log."
      />

      {!configured ? (
        <AdminServiceNotice error="SUPABASE_SERVICE_ROLE_KEY is required for admin FP rewards." />
      ) : (
        <AdminFpRewardsClient />
      )}
    </div>
  );
}
