'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireAdminProfile } from '@backend/auth/guards';
import { APP_ROLES, isAdminRole, type AppRole } from '@shared/auth/roles';
import { authorizeFpReward, authorizeRoleChange, authorizeUserStatusChange } from '@/lib/admin-auth';
import { getSupabaseServiceClient } from '@backend/supabase/server';
import type { Database, Json } from '@/types/database';

type AccountStatus = Database['public']['Enums']['account_status'];
type CompetitionStatus = Database['public']['Enums']['competition_status'];

const TERMINAL_COMPETITION_STATUSES: CompetitionStatus[] = ['completed', 'settled', 'cancelled'];

function competitionsPath(message: string, tone: 'success' | 'error' = 'success'): string {
  return `/admin/competitions?message=${encodeURIComponent(message)}&tone=${tone}`;
}

function usersPath(message: string, tone: 'success' | 'error' = 'success', page = 1): string {
  return `/admin/users?message=${encodeURIComponent(message)}&tone=${tone}&page=${page}`;
}

function serviceClientOrRedirect(path: string) {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY) {
    redirect(
      `${path}${path.includes('?') ? '&' : '?'}message=${encodeURIComponent(
        'SUPABASE_SERVICE_ROLE_KEY is required for admin operations.'
      )}&tone=error`
    );
  }

  try {
    return getSupabaseServiceClient();
  } catch {
    redirect(
      `${path}${path.includes('?') ? '&' : '?'}message=${encodeURIComponent(
        'Unable to initialise the admin data client.'
      )}&tone=error`
    );
  }
}

function stringField(formData: FormData, key: string): string {
  const value = formData.get(key);
  return typeof value === 'string' ? value.trim() : '';
}

function parseUsdcAmount(value: string): string | null {
  const match = /^(\d{1,18})(?:\.(\d{1,6}))?$/.exec(value);
  if (!match) return null;

  const whole = BigInt(match[1]);
  const fraction = BigInt((match[2] ?? '').padEnd(6, '0'));
  const baseUnits = whole * 1_000_000n + fraction;

  if (baseUnits <= 0n) return null;
  return baseUnits.toString();
}

function parseNonNegativeUsdcAmount(value: string): string | null {
  const match = /^(\d{1,18})(?:\.(\d{1,6}))?$/.exec(value);
  if (!match) return null;
  const whole = BigInt(match[1]);
  const fraction = BigInt((match[2] ?? '').padEnd(6, '0'));
  return (whole * 1_000_000n + fraction).toString();
}

function parseRequiredDate(value: string): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value
  );
}

async function writeAudit(
  actorId: string,
  actorRole: AppRole,
  action: string,
  targetType: string,
  targetId: string,
  details: Json
): Promise<boolean> {
  try {
    const service = getSupabaseServiceClient();
    const { error } = await service.from('admin_audit_logs').insert({
      actor_id: actorId,
      actor_role: actorRole,
      action,
      target_type: targetType,
      target_id: targetId,
      details,
    });
    return !error;
  } catch {
    return false;
  }
}

function refreshAdminPaths(extra?: string) {
  revalidatePath('/admin');
  revalidatePath('/admin/users');
  revalidatePath('/admin/audit-logs');
  if (extra) revalidatePath(extra);
}

export async function createCompetitionAction(formData: FormData): Promise<void> {
  const { profile } = await requireAdminProfile();
  const service = serviceClientOrRedirect('/admin/competitions');

  const name = stringField(formData, 'name');
  const description = stringField(formData, 'description') || null;
  const frequency = stringField(formData, 'frequency');
  const entryFeeRaw = stringField(formData, 'entryFee');
  const maxParticipantsRaw = stringField(formData, 'maxParticipants');
  const registrationOpensAt = parseRequiredDate(stringField(formData, 'registrationOpensAt'));
  const registrationClosesAt = parseRequiredDate(stringField(formData, 'registrationClosesAt'));
  const competitionStartsAt = parseRequiredDate(stringField(formData, 'competitionStartsAt'));
  const competitionEndsAt = parseRequiredDate(stringField(formData, 'competitionEndsAt'));

  if (name.length < 3 || name.length > 80) {
    redirect(competitionsPath('Competition name must be between 3 and 80 characters.', 'error'));
  }

  if (frequency !== 'daily' && frequency !== 'weekly') {
    redirect(competitionsPath('Select a valid competition frequency.', 'error'));
  }

  const entryFee = parseNonNegativeUsdcAmount(entryFeeRaw);
  if (!entryFee) {
    redirect(competitionsPath('Entry fee must be 0 (free entry) or a positive USDC amount with up to 6 decimals.', 'error'));
  }

  const maxParticipants = Number(maxParticipantsRaw);
  if (!Number.isInteger(maxParticipants) || maxParticipants < 2 || maxParticipants > 100_000) {
    redirect(competitionsPath('Maximum participants must be between 2 and 100,000.', 'error'));
  }

  if (
    !registrationOpensAt ||
    !registrationClosesAt ||
    !competitionStartsAt ||
    !competitionEndsAt
  ) {
    redirect(competitionsPath('Enter valid registration and competition dates.', 'error'));
  }

  if (registrationOpensAt >= registrationClosesAt) {
    redirect(competitionsPath('Registration must open before it closes.', 'error'));
  }

  if (registrationClosesAt > competitionStartsAt) {
    redirect(competitionsPath('Registration must close on or before the competition starts.', 'error'));
  }

  if (competitionStartsAt >= competitionEndsAt) {
    redirect(competitionsPath('The competition must end after it starts.', 'error'));
  }

  const { data, error } = await service
    .from('competitions')
    .insert({
      name,
      description,
      frequency,
      status: 'upcoming',
      entry_fee: entryFee,
      max_participants: maxParticipants,
      registration_opens_at: registrationOpensAt.toISOString(),
      registration_closes_at: registrationClosesAt.toISOString(),
      competition_starts_at: competitionStartsAt.toISOString(),
      competition_ends_at: competitionEndsAt.toISOString(),
      is_published: false,
      published_at: null,
      paused_from_status: null,
    })
    .select('id')
    .single();

  if (error || !data) {
    redirect(competitionsPath('Unable to create the competition. Check the dates and try again.', 'error'));
  }

  const audited = await writeAudit(profile.id, profile.role, 'competition.create', 'competition', data.id, {
    name,
    frequency,
    entry_fee: entryFee,
    max_participants: maxParticipants,
    published: false,
  });

  refreshAdminPaths('/admin/competitions');
  redirect(
    competitionsPath(
      audited
        ? 'Competition created as a draft. Review it, then publish it when ready.'
        : 'Competition created, but the audit log entry could not be written.'
    )
  );
}

export async function setCompetitionPublishedAction(formData: FormData): Promise<void> {
  const { profile } = await requireAdminProfile();
  const service = serviceClientOrRedirect('/admin/competitions');

  const competitionId = stringField(formData, 'competitionId');
  const publish = stringField(formData, 'publish') === 'true';

  if (!isUuid(competitionId)) {
    redirect(competitionsPath('Invalid competition reference.', 'error'));
  }

  const { data: competition, error: loadError } = await service
    .from('competitions')
    .select('id,status,is_published')
    .eq('id', competitionId)
    .maybeSingle();

  if (loadError || !competition) {
    redirect(competitionsPath('Competition not found.', 'error'));
  }

  if (publish && competition.status === 'cancelled') {
    redirect(competitionsPath('Cancelled competitions cannot be published.', 'error'));
  }

  const { error } = await service
    .from('competitions')
    .update({
      is_published: publish,
      published_at: publish ? new Date().toISOString() : null,
    })
    .eq('id', competitionId);

  if (error) {
    redirect(competitionsPath('Unable to update publication status.', 'error'));
  }

  const audited = await writeAudit(
    profile.id,
    profile.role,
    publish ? 'competition.publish' : 'competition.unpublish',
    'competition',
    competitionId,
    { previous: competition.is_published, next: publish }
  );

  refreshAdminPaths('/admin/competitions');
  redirect(
    competitionsPath(
      audited
        ? publish
          ? 'Competition published.'
          : 'Competition moved back to draft.'
        : 'Publication updated, but the audit log entry could not be written.'
    )
  );
}

export async function setCompetitionPausedAction(formData: FormData): Promise<void> {
  const { profile } = await requireAdminProfile();
  const service = serviceClientOrRedirect('/admin/competitions');

  const competitionId = stringField(formData, 'competitionId');
  const pause = stringField(formData, 'pause') === 'true';

  if (!isUuid(competitionId)) {
    redirect(competitionsPath('Invalid competition reference.', 'error'));
  }

  const { data: competition, error: loadError } = await service
    .from('competitions')
    .select('id,status,paused_from_status')
    .eq('id', competitionId)
    .maybeSingle();

  if (loadError || !competition) {
    redirect(competitionsPath('Competition not found.', 'error'));
  }

  if (pause) {
    if (competition.status === 'paused') {
      redirect(competitionsPath('Competition is already paused.', 'error'));
    }
    if (TERMINAL_COMPETITION_STATUSES.includes(competition.status)) {
      redirect(competitionsPath('Completed, settled or cancelled competitions cannot be paused.', 'error'));
    }
  } else if (competition.status !== 'paused') {
    redirect(competitionsPath('Competition is not paused.', 'error'));
  }

  const { error } = await service
    .from('competitions')
    .update(
      pause
        ? { status: 'paused', paused_from_status: competition.status }
        : {
            status: competition.paused_from_status ?? 'upcoming',
            paused_from_status: null,
          }
    )
    .eq('id', competitionId)
    .eq('status', competition.status);

  if (error) {
    redirect(competitionsPath('Unable to update the competition status.', 'error'));
  }

  const audited = await writeAudit(
    profile.id,
    profile.role,
    pause ? 'competition.pause' : 'competition.resume',
    'competition',
    competitionId,
    { previous: competition.status, resumed_to: pause ? null : competition.paused_from_status }
  );

  refreshAdminPaths('/admin/competitions');
  redirect(
    competitionsPath(
      audited
        ? pause
          ? 'Competition paused. Public access and operations are restricted.'
          : 'Competition resumed.'
        : 'Status updated, but the audit log entry could not be written.'
    )
  );
}

export async function updateCompetitionAction(formData: FormData): Promise<void> {
  const { profile } = await requireAdminProfile();
  const service = serviceClientOrRedirect('/admin/competitions');

  const competitionId = stringField(formData, 'competitionId');
  const name = stringField(formData, 'name');
  const description = stringField(formData, 'description') || null;
  const frequency = stringField(formData, 'frequency');
  const entryFeeRaw = stringField(formData, 'entryFee');
  const maxParticipantsRaw = stringField(formData, 'maxParticipants');
  const registrationOpensAt = parseRequiredDate(stringField(formData, 'registrationOpensAt'));
  const registrationClosesAt = parseRequiredDate(stringField(formData, 'registrationClosesAt'));
  const competitionStartsAt = parseRequiredDate(stringField(formData, 'competitionStartsAt'));
  const competitionEndsAt = parseRequiredDate(stringField(formData, 'competitionEndsAt'));

  if (!isUuid(competitionId)) redirect(competitionsPath('Invalid competition reference.', 'error'));
  if (name.length < 3 || name.length > 80) redirect(competitionsPath('Competition name must be between 3 and 80 characters.', 'error'));
  if (frequency !== 'daily' && frequency !== 'weekly') redirect(competitionsPath('Select a valid competition frequency.', 'error'));
  const entryFee = parseNonNegativeUsdcAmount(entryFeeRaw);
  if (!entryFee) redirect(competitionsPath('Entry fee must be 0 (free entry) or a positive USDC amount with up to 6 decimals.', 'error'));
  const maxParticipants = Number(maxParticipantsRaw);
  if (!Number.isInteger(maxParticipants) || maxParticipants < 2 || maxParticipants > 100_000) redirect(competitionsPath('Maximum participants must be between 2 and 100,000.', 'error'));
  if (!registrationOpensAt || !registrationClosesAt || !competitionStartsAt || !competitionEndsAt) redirect(competitionsPath('Enter valid registration and competition dates.', 'error'));
  if (registrationOpensAt >= registrationClosesAt) redirect(competitionsPath('Registration must open before it closes.', 'error'));
  if (registrationClosesAt > competitionStartsAt) redirect(competitionsPath('Registration must close on or before the competition starts.', 'error'));
  if (competitionStartsAt >= competitionEndsAt) redirect(competitionsPath('The competition must end after it starts.', 'error'));

  const { data: competition, error: loadError } = await service.from('competitions').select('id,status,is_published').eq('id', competitionId).maybeSingle();
  if (loadError || !competition) redirect(competitionsPath('Competition not found.', 'error'));
  if (competition.status !== 'upcoming') redirect(competitionsPath('Only upcoming competitions can be edited before activation.', 'error'));
  if (competition.is_published) redirect(competitionsPath('Unpublish the competition before editing pre-activation details.', 'error'));

  const { error } = await service.from('competitions').update({
    name,
    description,
    frequency,
    entry_fee: entryFee,
    max_participants: maxParticipants,
    registration_opens_at: registrationOpensAt.toISOString(),
    registration_closes_at: registrationClosesAt.toISOString(),
    competition_starts_at: competitionStartsAt.toISOString(),
    competition_ends_at: competitionEndsAt.toISOString(),
  }).eq('id', competitionId).eq('status', 'upcoming').eq('is_published', false);

  if (error) redirect(competitionsPath('Unable to update competition details.', 'error'));

  const audited = await writeAudit(profile.id, profile.role, 'competition.update', 'competition', competitionId, { name, frequency, entry_fee: entryFee, max_participants: maxParticipants });
  refreshAdminPaths('/admin/competitions');
  redirect(competitionsPath(audited ? 'Competition details updated.' : 'Competition updated, but the audit log entry could not be written.'));
}

export async function transitionCompetitionStatusAction(formData: FormData): Promise<void> {
  const { profile } = await requireAdminProfile();
  const service = serviceClientOrRedirect('/admin/competitions');
  const competitionId = stringField(formData, 'competitionId');
  const nextStatus = stringField(formData, 'status') as CompetitionStatus;
  const allowed: CompetitionStatus[] = ['upcoming','registration_open','registration_closed','in_progress','completed','settled','cancelled','paused'];
  if (!isUuid(competitionId) || !allowed.includes(nextStatus)) redirect(competitionsPath('Invalid status transition request.', 'error'));

  const { data: competition, error: loadError } = await service.from('competitions').select('id,status,paused_from_status,is_published').eq('id', competitionId).maybeSingle();
  if (loadError || !competition) redirect(competitionsPath('Competition not found.', 'error'));

  const update: Partial<Database['public']['Tables']['competitions']['Update']> = { status: nextStatus };
  if (nextStatus === 'paused') {
    if (competition.status === 'paused') redirect(competitionsPath('Competition is already paused.', 'error'));
    update.paused_from_status = competition.status;
    update.is_published = false;
    update.published_at = null;
  } else if (competition.status === 'paused' && nextStatus !== 'cancelled') {
    update.paused_from_status = null;
  }
  if (nextStatus === 'cancelled') {
    update.is_published = false;
    update.published_at = null;
    update.paused_from_status = null;
  }
  // do not auto-publish; publish remains explicit

  const { error } = await service.from('competitions').update(update).eq('id', competitionId).eq('status', competition.status);
  if (error) {
    const msg = (error.message || '').includes('Invalid competition status transition')
      ? 'Invalid competition status transition for the current state.'
      : 'Unable to update competition status.';
    redirect(competitionsPath(msg, 'error'));
  }

  const audited = await writeAudit(profile.id, profile.role, 'competition.status_transition', 'competition', competitionId, { previous: competition.status, next: nextStatus });
  refreshAdminPaths('/admin/competitions');
  redirect(competitionsPath(audited ? `Competition status updated to ${nextStatus.replaceAll('_', ' ')}.` : 'Status updated, but the audit log entry could not be written.'));
}

export async function cancelCompetitionAction(formData: FormData): Promise<void> {
  const { profile } = await requireAdminProfile();
  const service = serviceClientOrRedirect('/admin/competitions');

  const competitionId = stringField(formData, 'competitionId');
  const confirmation = stringField(formData, 'confirmation');

  if (!isUuid(competitionId)) {
    redirect(competitionsPath('Invalid competition reference.', 'error'));
  }

  if (confirmation !== 'CANCEL') {
    redirect(competitionsPath('Type CANCEL to confirm cancellation.', 'error'));
  }

  const { data: competition, error: loadError } = await service
    .from('competitions')
    .select('id,status,is_settled')
    .eq('id', competitionId)
    .maybeSingle();

  if (loadError || !competition) {
    redirect(competitionsPath('Competition not found.', 'error'));
  }

  if (competition.is_settled) {
    redirect(competitionsPath('Settled competitions cannot be cancelled.', 'error'));
  }

  const { error } = await service
    .from('competitions')
    .update({
      status: 'cancelled',
      is_published: false,
      published_at: null,
      paused_from_status: null,
    })
    .eq('id', competitionId);

  if (error) {
    redirect(competitionsPath('Unable to cancel the competition.', 'error'));
  }

  const audited = await writeAudit(
    profile.id,
    profile.role,
    'competition.cancel',
    'competition',
    competitionId,
    { previous_status: competition.status }
  );

  refreshAdminPaths('/admin/competitions');
  redirect(
    competitionsPath(
      audited
        ? 'Competition cancelled and removed from public view.'
        : 'Competition cancelled, but the audit log entry could not be written.'
    )
  );
}

export async function updateUserRoleAction(formData: FormData): Promise<void> {
  const { profile } = await requireAdminProfile();
  const service = serviceClientOrRedirect('/admin/users');

  const userId = stringField(formData, 'userId');
  const role = stringField(formData, 'role') as AppRole;
  const reason = stringField(formData, 'reason') || 'Role updated via admin dashboard';
  const confirmed = stringField(formData, 'confirmed') === 'true';

  if (!isUuid(userId) || !APP_ROLES.includes(role)) {
    redirect(usersPath('Invalid user or role.', 'error'));
  }

  if (reason.length < 3 || reason.length > 300) {
    redirect(usersPath('Provide a reason (3–300 characters) for this role change.', 'error'));
  }

  const isSensitiveChange = role === 'admin' || role === 'super_admin';
  if (isSensitiveChange && !confirmed) {
    redirect(usersPath('Please confirm sensitive role changes before submitting.', 'error'));
  }

  const { data: target, error: loadError } = await service
    .from('profiles')
    .select('id,role,status')
    .eq('id', userId)
    .maybeSingle();

  if (loadError || !target) {
    redirect(usersPath('User not found.', 'error'));
  }

  const { count: superAdminCount } = await service
    .from('profiles')
    .select('id', { count: 'exact', head: true })
    .eq('role', 'super_admin')
    .eq('status', 'active');

  const decision = authorizeRoleChange({
    actorId: profile.id,
    actorRole: profile.role as AppRole,
    targetUserId: userId,
    currentTargetRole: target.role as AppRole,
    nextRole: role,
    remainingSuperAdmins: superAdminCount ?? 0,
    allowAdminGrantByAdmin: false,
  });

  if (!decision.allowed) {
    redirect(usersPath(decision.reason ?? 'Not authorized to make this role change.', 'error'));
  }

  const { error } = await (service.rpc as any)('manage_user_role', {
    p_actor_id: profile.id,
    p_target_user_id: userId,
    p_next_role: role,
    p_reason: reason,
    p_allow_admin_grant: false,
  });

  if (error) {
    redirect(usersPath(error.message || 'Unable to update the role.', 'error'));
  }

  refreshAdminPaths('/admin/users');
  redirect(usersPath(`Role updated to ${role.replace('_', ' ')} and recorded in audit log.`));
}

export async function updateUserStatusAction(formData: FormData): Promise<void> {
  const { profile } = await requireAdminProfile();
  const service = serviceClientOrRedirect('/admin/users');

  const userId = stringField(formData, 'userId');
  const status = stringField(formData, 'status') as AccountStatus;

  if (!isUuid(userId) || !['active', 'suspended', 'deleted'].includes(status)) {
    redirect(usersPath('Invalid user or account status.', 'error'));
  }

  if (userId === profile.id) {
    redirect(usersPath('You cannot change your own account status.', 'error'));
  }

  if (status === 'deleted') {
    redirect(usersPath('Use the Supabase dashboard for permanent account deletion.', 'error'));
  }

  const { data: target, error: loadError } = await service
    .from('profiles')
    .select('id,role,status')
    .eq('id', userId)
    .maybeSingle();

  if (loadError || !target) {
    redirect(usersPath('User not found.', 'error'));
  }

  const statusDecision = authorizeUserStatusChange({
    actorId: profile.id,
    actorRole: profile.role as AppRole,
    targetUserId: userId,
    targetRole: target.role as AppRole,
  });

  if (!statusDecision.allowed) {
    redirect(usersPath(statusDecision.reason ?? 'Not authorized to change account status.', 'error'));
  }

  const reason =
    stringField(formData, 'reason') ||
    (status === 'suspended' ? 'Suspended via admin dashboard' : 'Reactivated via admin dashboard');

  const { error } = await (service.rpc as any)('manage_user_status', {
    p_actor_id: profile.id,
    p_target_user_id: userId,
    p_next_status: status,
    p_reason: reason,
  });

  if (error) {
    redirect(usersPath(error.message || 'Unable to update the account status.', 'error'));
  }

  refreshAdminPaths('/admin/users');
  redirect(
    usersPath(
      status === 'suspended'
        ? 'User suspended and recorded in audit log.'
        : 'User reactivated and recorded in audit log.'
    )
  );
}

export async function awardUserFpAction(formData: FormData): Promise<void> {
  const { profile } = await requireAdminProfile();
  const service = serviceClientOrRedirect('/admin/users');

  const recipientId = stringField(formData, 'userId');
  const amountRaw = stringField(formData, 'amountFp');
  const reason = stringField(formData, 'reason');
  const amountFp = Number(amountRaw);

  const decision = authorizeFpReward({
    actorId: profile.id,
    actorRole: profile.role,
    recipientId,
    amountFp,
    reason,
  });

  if (!decision.allowed) {
    redirect(usersPath(decision.reason, 'error'));
  }

  const { data: target, error: targetError } = await service
    .from('profiles')
    .select('id')
    .eq('id', recipientId)
    .maybeSingle();

  if (targetError || !target) {
    redirect(usersPath('Recipient user not found.', 'error'));
  }

  const idempotencyKey = `admin_fp_award:${profile.id}:${recipientId}:${decision.record.timestamp}`;
  const { error } = await (service.rpc as any)('admin_award_fp', {
    p_administrator_id: decision.record.administratorId,
    p_recipient_id: decision.record.recipientId,
    p_amount: decision.record.amountFp,
    p_reason: decision.record.reason,
    p_idempotency_key: idempotencyKey,
    p_metadata: {
      administratorRole: decision.record.administratorRole,
      timestamp: decision.record.timestamp,
    },
  });

  if (error) {
    redirect(usersPath(`Unable to award FP: ${error.message}`, 'error'));
  }

  const audited = await writeAudit(
    profile.id,
    profile.role,
    'fp.admin_award',
    'profile',
    recipientId,
    {
      administrator_id: decision.record.administratorId,
      recipient_id: decision.record.recipientId,
      amount_fp: decision.record.amountFp,
      reason: decision.record.reason,
      timestamp: decision.record.timestamp,
    }
  );

  refreshAdminPaths('/admin/users');
  redirect(
    usersPath(
      audited
        ? `Awarded ${decision.record.amountFp} FP to user.`
        : `Awarded ${decision.record.amountFp} FP, but the audit log entry could not be written.`
    )
  );
}
