'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireAdminProfile, requireFinancialAdminProfile } from '@backend/auth/guards';
import { formatUSDC } from '@/lib/formatters';
import { APP_ROLES, isAdminRole, type AppRole } from '@shared/auth/roles';
import {
  authorizeFinancialAdmin,
  authorizeRoleChange,
  authorizeUserStatusChange,
} from '@/lib/admin-auth';
import {
  verifyAndConfirmEscrowSettlement,
  verifyAndLinkEscrowCompetition,
  verifyAndRecordAdminPrizeFunding,
  verifyAndRecordEscrowLifecycleTx,
  verifyAndRecordParticipantEscrowEntry,
} from '@backend/escrow/service';
import { approveAdminSelectedWinners } from '@backend/escrow/winner-selection';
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
      details: details ?? {},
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

function isMissingWinnerSelectionColumnError(error: { code?: string | null; message?: string | null } | null | undefined): boolean {
  if (!error) return false;
  if (error.code === '42703' || error.code === 'PGRST204') {
    return /winner_selection_mode/i.test(String(error.message ?? '')) || error.code === 'PGRST204';
  }
  return /winner_selection_mode/i.test(String(error.message ?? ''));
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
  const winnerSelectionMode = stringField(formData, 'winnerSelectionMode') || 'admin_selected';

  if (name.length < 3 || name.length > 80) {
    redirect(competitionsPath('Competition name must be between 3 and 80 characters.', 'error'));
  }

  if (winnerSelectionMode !== 'admin_selected') {
    redirect(competitionsPath('Select a valid winner selection mode.', 'error'));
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

  const basePayload = {
    name,
    description,
    frequency: frequency as 'daily' | 'weekly',
    status: 'upcoming' as const,
    entry_fee: entryFee as unknown as number,
    max_participants: maxParticipants,
    registration_opens_at: registrationOpensAt.toISOString(),
    registration_closes_at: registrationClosesAt.toISOString(),
    competition_starts_at: competitionStartsAt.toISOString(),
    competition_ends_at: competitionEndsAt.toISOString(),
    is_published: false,
    published_at: null,
    paused_from_status: null,
  };

  const { data, error } = await service
    .from('competitions')
    .insert({
      ...basePayload,
      winner_selection_mode: winnerSelectionMode,
    })
    .select('id')
    .single();

  if (error && isMissingWinnerSelectionColumnError(error)) {
    redirect(competitionsPath('Winner approval migrations are required.', 'error'));
  }

  if (error || !data) {
    redirect(competitionsPath('Unable to create the competition. Check the dates and try again.', 'error'));
  }

  const audited = await writeAudit(profile.id, profile.role, 'competition.create', 'competition', data.id, {
    name,
    frequency,
    entry_fee: entryFee,
    max_participants: maxParticipants,
    winner_selection_mode: winnerSelectionMode,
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
  const winnerSelectionMode = stringField(formData, 'winnerSelectionMode') || 'admin_selected';

  if (!isUuid(competitionId)) redirect(competitionsPath('Invalid competition reference.', 'error'));
  if (winnerSelectionMode !== 'admin_selected') {
    redirect(competitionsPath('Select a valid winner selection mode.', 'error'));
  }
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

  const updatePayload = {
    name,
    description,
    frequency: frequency as 'daily' | 'weekly',
    entry_fee: entryFee as unknown as number,
    max_participants: maxParticipants,
    registration_opens_at: registrationOpensAt.toISOString(),
    registration_closes_at: registrationClosesAt.toISOString(),
    competition_starts_at: competitionStartsAt.toISOString(),
    competition_ends_at: competitionEndsAt.toISOString(),
  };

  const { error } = await service.from('competitions').update({
    ...updatePayload,
    winner_selection_mode: winnerSelectionMode,
  }).eq('id', competitionId).eq('status', 'upcoming').eq('is_published', false);

  if (error && isMissingWinnerSelectionColumnError(error)) {
    redirect(competitionsPath('Winner approval migrations are required.', 'error'));
  }

  if (error) redirect(competitionsPath('Unable to update competition details.', 'error'));

  const audited = await writeAudit(profile.id, profile.role, 'competition.update', 'competition', competitionId, { name, frequency, entry_fee: entryFee, max_participants: maxParticipants, winner_selection_mode: winnerSelectionMode });
  refreshAdminPaths('/admin/competitions');
  redirect(competitionsPath(audited ? 'Competition details updated.' : 'Competition updated, but the audit log entry could not be written.'));
}

export async function transitionCompetitionStatusAction(formData: FormData): Promise<void> {
  const { profile } = await requireAdminProfile();
  const service = serviceClientOrRedirect('/admin/competitions');
  const competitionId = stringField(formData, 'competitionId');
  const nextStatus = stringField(formData, 'status') as CompetitionStatus;
  const allowed: CompetitionStatus[] = ['upcoming','registration_open','registration_closed','in_progress','completed','cancelled','paused'];
  if (!isUuid(competitionId) || !allowed.includes(nextStatus)) {
    redirect(
      competitionsPath(
        nextStatus === ('settled' as CompetitionStatus)
          ? 'Manual settlement is blocked. Use Verified On-Chain Settlement after confirming CompetitionSettled on Base Sepolia.'
          : 'Invalid status transition request.',
        'error'
      )
    );
  }

  const { data: competition, error: loadError } = await service.from('competitions').select('*').eq('id', competitionId).maybeSingle();
  if (loadError || !competition) redirect(competitionsPath('Competition not found.', 'error'));

  if (
    competition.status === 'paused' &&
    competition.paused_from_status === 'upcoming' &&
    (nextStatus === 'in_progress' || nextStatus === 'registration_closed' || nextStatus === 'completed')
  ) {
    redirect(competitionsPath('Cannot skip registration stages when resuming an upcoming competition.', 'error'));
  }

  // Automatic winner selection must never be marked completed before scoring has finalized rankings.
  // Admin-selected competitions may complete first; their winners are approved explicitly afterwards.
  if (nextStatus === 'completed') {
    const mode = (competition as { winner_selection_mode?: string | null }).winner_selection_mode;
    if (mode !== 'admin_selected') {
      const { count, error: scoreCountErr } = await (service.from('competition_scores' as any) as any)
        .select('id', { count: 'exact', head: true })
        .eq('competition_id', competitionId);
      if (scoreCountErr) {
        redirect(competitionsPath('Unable to confirm finalized scoring before completing the competition.', 'error'));
      }
      if (!count || count < 1) {
        redirect(
          competitionsPath(
            'Automatic winner selection cannot complete before scoring finalizes rankings. Run scoring first.',
            'error'
          )
        );
      }
    }
  }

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

export async function setWinnerSelectionModeAction(formData: FormData): Promise<void> {
  const { profile } = await requireAdminProfile();
  const service = serviceClientOrRedirect('/admin/competitions');

  const competitionId = stringField(formData, 'competitionId');
  const mode = stringField(formData, 'winnerSelectionMode');
  if (!isUuid(competitionId) || mode !== 'admin_selected') {
    redirect(competitionsPath('Invalid winner selection mode request.', 'error'));
  }

  const { data: competition, error: loadError } = await service
    .from('competitions')
    .select('*')
    .eq('id', competitionId)
    .maybeSingle();
  if (loadError || !competition) redirect(competitionsPath('Competition not found.', 'error'));

  const status = (competition as { status: string }).status;
  if (status === 'settled' || status === 'cancelled') {
    redirect(competitionsPath('Winner selection mode cannot change after settlement or cancellation.', 'error'));
  }
  if ((competition as { winner_selection_mode?: string | null }).winner_selection_mode === mode) {
    redirect(competitionsPath('Winner selection mode is already set.', 'error'));
  }

  const { error } = await service
    .from('competitions')
    .update({ winner_selection_mode: mode } as never)
    .eq('id', competitionId).eq('status', status as CompetitionStatus).eq('winner_selection_mode', 'automatic');
  if (error) {
    redirect(
      competitionsPath(
        isMissingWinnerSelectionColumnError(error)
          ? 'Winner selection mode requires the pending winner-selection migration (20261211000005).'
          : 'Unable to update winner selection mode.',
        'error'
      )
    );
  }

  const audited = await writeAudit(
    profile.id,
    profile.role,
    'competition.winner_selection_mode',
    'competition',
    competitionId,
    { mode }
  );
  refreshAdminPaths('/admin/competitions');
  redirect(
    competitionsPath(
      audited
        ? 'Administrator approval is required for settlement.'
        : 'Winner selection mode updated, but the audit log entry could not be written.'
    )
  );
}

export async function approveCompetitionWinnersAction(formData: FormData): Promise<void> {
  const { profile } = await requireFinancialAdminProfile();
  const fin = authorizeFinancialAdmin({ actorRole: profile.role as AppRole });
  if (!fin.allowed) redirect(competitionsPath(fin.reason ?? 'Not authorized.', 'error'));
  const service = serviceClientOrRedirect('/admin/competitions');

  const competitionId = stringField(formData, 'competitionId');
  const note = stringField(formData, 'approvalNote');
  const winnerUserIds = formData
    .getAll('winnerUserIds')
    .map((v) => (typeof v === 'string' ? v.trim() : ''))
    .filter(Boolean);

  if (!isUuid(competitionId)) {
    redirect(competitionsPath('Invalid competition reference.', 'error'));
  }
  if (winnerUserIds.length === 0) {
    redirect(competitionsPath('Select at least one verified winner to approve.', 'error'));
  }
  if (winnerUserIds.some((id) => !isUuid(id))) {
    redirect(competitionsPath('Winner selection contains an invalid participant reference.', 'error'));
  }

  const winners = winnerUserIds.map(userId => {
    const amount = parseUsdcAmount(stringField(formData, `payout_${userId}`));
    if (!amount) redirect(competitionsPath('Enter a positive USDC payout with up to six decimals for each winner.', 'error'));
    return { userId, amountBaseUnits: BigInt(amount) };
  });
  const res = await approveAdminSelectedWinners(
    {
      competitionId,
      approvedByUserId: profile.id,
      note: note || null,
      winners,
    },
    service
  );
  if (!res.ok) redirect(competitionsPath(res.error, 'error'));

  await writeAudit(profile.id, profile.role, 'competition.winners_approved', 'competition', competitionId, {
    approval_batch_id: res.batchId,
    winner_count: res.plan.winners.length,
    result_hash: res.plan.resultHash,
    total_distributable_base_units: res.plan.totalDistributableBaseUnits.toString(),
    winners: res.plan.winnerUserIds,
    amounts_base_units: res.plan.amounts.map(String),
  });

  refreshAdminPaths('/admin/competitions');
  redirect(
    competitionsPath(
      `Approved ${res.plan.winners.length} winner(s). Settlement plan result hash ${res.plan.resultHash.slice(0, 10)}… is ready for on-chain settlement.`
    )
  );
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

  // If the competition is linked to on-chain CompetitionEscrow, refuse DB-only cancellation
  // so database state cannot diverge from on-chain escrow refunds.
  const { data: escrowLink } = await (service.from('competitions') as any)
    .select('escrow_competition_id')
    .eq('id', competitionId)
    .maybeSingle();
  const linkedEscrowId = (escrowLink as { escrow_competition_id?: string | number | null } | null)
    ?.escrow_competition_id;
  if (linkedEscrowId) {
    redirect(
      competitionsPath(
        `This competition is linked to on-chain CompetitionEscrow #${linkedEscrowId}. Cancel it on Base Sepolia first, then submit the confirmed CompetitionCancelled tx hash under Base Sepolia Escrow Verification.`,
        'error'
      )
    );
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

function financialsPath(message: string, tone: 'success' | 'error' = 'success'): string {
  return `/admin/financials?message=${encodeURIComponent(message)}&tone=${tone}`;
}

export async function linkEscrowCompetitionAction(formData: FormData): Promise<void> {
  const { profile } = await requireFinancialAdminProfile();
  const fin = authorizeFinancialAdmin({ actorRole: profile.role as AppRole });
  if (!fin.allowed) redirect(competitionsPath(fin.reason ?? 'Not authorized.', 'error'));

  const competitionId = stringField(formData, 'competitionId');
  const txHash = stringField(formData, 'txHash');
  if (!isUuid(competitionId) || !txHash) {
    redirect(competitionsPath('Valid competition ID and Base Sepolia tx hash are required.', 'error'));
  }

  const res = await verifyAndLinkEscrowCompetition({
    competitionId,
    txHash,
    actorUserId: profile.id,
  });
  if (!res.ok) {
    redirect(competitionsPath(res.error, 'error'));
  }

  await writeAudit(profile.id, profile.role, 'escrow.link_competition', 'competition', competitionId, {
    escrow_competition_id: res.escrowCompetitionId.toString(),
    tx_hash: txHash,
    confirmations: res.confirmations,
  });

  refreshAdminPaths('/admin/competitions');
  redirect(
    competitionsPath(
      `Verified CompetitionCreated on Base Sepolia (#${res.escrowCompetitionId.toString()}, ${res.confirmations} confirmations).`
    )
  );
}

export async function verifyAdminPrizeFundingAction(formData: FormData): Promise<void> {
  const { profile } = await requireFinancialAdminProfile();
  const fin = authorizeFinancialAdmin({ actorRole: profile.role as AppRole });
  if (!fin.allowed) redirect(competitionsPath(fin.reason ?? 'Not authorized.', 'error'));

  const competitionId = stringField(formData, 'competitionId');
  const txHash = stringField(formData, 'txHash');
  if (!isUuid(competitionId) || !txHash) {
    redirect(competitionsPath('Valid competition ID and Base Sepolia AdminPrizeContributed tx hash are required.', 'error'));
  }

  const res = await verifyAndRecordAdminPrizeFunding({
    competitionId,
    txHash,
    adminUserId: profile.id,
  });
  if (!res.ok) {
    redirect(competitionsPath(res.error, 'error'));
  }

  await writeAudit(profile.id, profile.role, 'escrow.admin_prize_fund_verified', 'competition', competitionId, {
    escrow_competition_id: res.escrowCompetitionId.toString(),
    admin_wallet: res.adminWalletAddress,
    amount_base_units: res.amountBaseUnits.toString(),
    tx_hash: txHash,
    confirmations: res.confirmations,
  });

  refreshAdminPaths('/admin/competitions');
  revalidatePath('/admin/financials');
  redirect(
    competitionsPath(
      `Verified ${formatUSDC(res.amountBaseUnits)} USDC gross admin funding on Base Sepolia (${res.confirmations} confirmations, 5% combined-gross fee applied).`
    )
  );
}

export async function verifyEscrowSettlementAction(formData: FormData): Promise<void> {
  const { profile } = await requireFinancialAdminProfile();
  const fin = authorizeFinancialAdmin({ actorRole: profile.role as AppRole });
  if (!fin.allowed) redirect(competitionsPath(fin.reason ?? 'Not authorized.', 'error'));

  const competitionId = stringField(formData, 'competitionId');
  const txHash = stringField(formData, 'txHash');
  if (!isUuid(competitionId) || !txHash) {
    redirect(competitionsPath('Valid competition ID and Base Sepolia CompetitionSettled tx hash are required.', 'error'));
  }

  const res = await verifyAndConfirmEscrowSettlement({
    competitionId,
    txHash,
    actorUserId: profile.id,
  });
  if (!res.ok) {
    redirect(competitionsPath(res.error, 'error'));
  }

  await writeAudit(profile.id, profile.role, 'escrow.settlement_verified', 'competition', competitionId, {
    result_hash: res.resultHash,
    winner_count: res.winnerCount,
    total_distributed_base_units: res.totalDistributedBaseUnits.toString(),
    tx_hash: txHash,
    confirmations: res.confirmations,
  });

  refreshAdminPaths('/admin/competitions');
  revalidatePath('/admin/financials');
  redirect(
    competitionsPath(
      `Verified CompetitionSettled on Base Sepolia (${res.winnerCount} winners, ${formatUSDC(res.totalDistributedBaseUnits)} USDC, ${res.confirmations} confirmations).`
    )
  );
}

export async function verifyEscrowLifecycleTxAction(formData: FormData): Promise<void> {
  const { profile } = await requireFinancialAdminProfile();
  const fin = authorizeFinancialAdmin({ actorRole: profile.role as AppRole });
  if (!fin.allowed) redirect(competitionsPath(fin.reason ?? 'Not authorized.', 'error'));

  const competitionId = stringField(formData, 'competitionId');
  const txHash = stringField(formData, 'txHash');
  const expectedType = stringField(formData, 'expectedType') as 'cancel' | 'prize_claim' | 'fee_claim' | 'refund';
  if (
    !isUuid(competitionId) ||
    !txHash ||
    !['cancel', 'prize_claim', 'fee_claim', 'refund'].includes(expectedType)
  ) {
    redirect(competitionsPath('Invalid escrow lifecycle verification input.', 'error'));
  }

  const res = await verifyAndRecordEscrowLifecycleTx({
    competitionId,
    txHash,
    actorUserId: profile.id,
    expectedType,
  });
  if (!res.ok) {
    redirect(competitionsPath(res.error, 'error'));
  }

  await writeAudit(profile.id, profile.role, `escrow.${expectedType}_verified`, 'competition', competitionId, {
    event_name: res.eventName,
    tx_hash: txHash,
    confirmations: res.confirmations,
  });

  refreshAdminPaths('/admin/competitions');
  revalidatePath('/admin/financials');
  redirect(competitionsPath(`Verified ${res.eventName} on Base Sepolia (${res.confirmations} confs).`));
}

export async function verifyParticipantEscrowEntryAction(formData: FormData): Promise<void> {
  const { profile } = await requireFinancialAdminProfile();
  const fin = authorizeFinancialAdmin({ actorRole: profile.role as AppRole });
  if (!fin.allowed) redirect(competitionsPath(fin.reason ?? 'Not authorized.', 'error'));

  const competitionId = stringField(formData, 'competitionId');
  const participantUserId = stringField(formData, 'participantUserId');
  const txHash = stringField(formData, 'txHash');
  if (!isUuid(competitionId) || !isUuid(participantUserId) || !txHash) {
    redirect(competitionsPath('Valid competition ID, participant user ID, and Base Sepolia CompetitionEntered tx hash are required.', 'error'));
  }

  const res = await verifyAndRecordParticipantEscrowEntry({
    competitionId,
    participantUserId,
    txHash,
  });
  if (!res.ok) {
    redirect(competitionsPath(res.error, 'error'));
  }

  await writeAudit(profile.id, profile.role, 'escrow.participant_entry_verified', 'competition', competitionId, {
    escrow_competition_id: res.escrowCompetitionId.toString(),
    participant_user_id: participantUserId,
    participant_wallet: res.participantAddress,
    entry_fee_base_units: res.entryFeeBaseUnits.toString(),
    tx_hash: txHash,
    confirmations: res.confirmations,
  });

  refreshAdminPaths('/admin/competitions');
  revalidatePath('/admin/financials');
  redirect(
    competitionsPath(
      `Verified CompetitionEntered on Base Sepolia (#${res.escrowCompetitionId.toString()}, ${res.confirmations} confs).`
    )
  );
}

export async function adminReleaseWithdrawalAction(formData: FormData): Promise<void> {
  const { profile } = await requireFinancialAdminProfile();
  const fin = authorizeFinancialAdmin({ actorRole: profile.role as AppRole });
  if (!fin.allowed) redirect(financialsPath(fin.reason ?? 'Not authorized.', 'error'));

  const withdrawalId = stringField(formData, 'withdrawalId');
  const reason = stringField(formData, 'reason') || 'Released by administrator (signing disabled)';
  if (!isUuid(withdrawalId)) {
    redirect(financialsPath('Invalid withdrawal ID.', 'error'));
  }

  const service = serviceClientOrRedirect('/admin/financials');
  const { error } = await (service.rpc as any)('release_usdc_withdrawal_reservation', {
    p_withdrawal_id: withdrawalId,
    p_failure_reason: reason.slice(0, 240),
  });
  if (error) {
    redirect(financialsPath(`Failed to release withdrawal reservation: ${error.message}`, 'error'));
  }

  await writeAudit(profile.id, profile.role, 'usdc.withdrawal_released', 'withdrawal', withdrawalId, {
    reason: reason.slice(0, 240),
  });

  revalidatePath('/admin/financials');
  revalidatePath('/wallet');
  redirect(financialsPath('Withdrawal reservation released back to user available balance.'));
}
