'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireAdminProfile } from '@backend/auth/guards';
import { authorizeFinancialAdmin } from '@/lib/admin-auth';
import type { AppRole } from '@shared/auth/roles';
import { getSupabaseServiceClient } from '@backend/supabase/server';
import {
  createAdminChainTxIntent,
  requeueRetryableAdminTxIntent,
  type ControlPlaneResult,
  type CreateAdminTxIntentInput,
} from '@backend/signing/control-plane';
import { enqueueTreasuryWithdrawalIntent } from '@backend/signing/withdrawal-bridge';

async function dispatchAdminTxIntent(input: CreateAdminTxIntentInput): Promise<ControlPlaneResult> {
  if (process.env.HOSTED_ESCROW_ADMIN_CONTROL_PLANE_ENABLED === 'true') {
    const { createHostedAdminEscrowIntent } = await import('@backend/signing/hosted-admin');
    return createHostedAdminEscrowIntent(input);
  }
  return createAdminChainTxIntent(input);
}
import { prepareEscrowSettlementForCompetition } from '@backend/escrow/service';

function path(message: string, tone: 'success' | 'error' = 'success'): string {
  return `/admin/competitions?message=${encodeURIComponent(message)}&tone=${tone}`;
}
function txPath(message: string, tone: 'success' | 'error' = 'success'): string {
  return `/admin/tx-intents?message=${encodeURIComponent(message)}&tone=${tone}`;
}
function isUuid(v: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
}
function s(formData: FormData, key: string): string {
  const v = formData.get(key);
  return typeof v === 'string' ? v.trim() : '';
}
function decimalUsdcToBaseUnits(value: string | number | null | undefined): bigint {
  if (value === null || value === undefined) return 0n;
  const raw = String(value).trim();
  const m = /^(\d+)(?:\.(\d+))?$/.exec(raw);
  if (!m) return 0n;
  const whole = BigInt(m[1]);
  const frac = BigInt((m[2] ?? '').slice(0, 6).padEnd(6, '0'));
  return whole * 1_000_000n + frac;
}
function serviceOrRedirect() {
  try { return getSupabaseServiceClient(); } catch { redirect(path('Admin service client unavailable.', 'error')); }
}
async function audit(actorId: string, actorRole: AppRole, action: string, targetId: string, details: Record<string, unknown>) {
  try {
    const service = getSupabaseServiceClient();
    await service.from('admin_audit_logs').insert({
      actor_id: actorId,
      actor_role: actorRole,
      action,
      target_type: 'chain_tx_intent',
      target_id: targetId,
      details: details as any,
    });
  } catch { /* best-effort, never blocks status return */ }
}

export async function createEscrowCompetitionIntentAction(formData: FormData): Promise<void> {
  const { profile } = await requireAdminProfile();
  const fin = authorizeFinancialAdmin({ actorRole: profile.role as AppRole });
  if (!fin.allowed) redirect(path(fin.reason ?? 'Not authorized.', 'error'));
  const competitionId = s(formData, 'competitionId');
  if (!isUuid(competitionId)) redirect(path('Invalid competition id.', 'error'));
  const service = serviceOrRedirect();
  const { data: comp, error } = await service.from('competitions').select('*').eq('id', competitionId).maybeSingle();
  if (error || !comp) redirect(path('Competition not found.', 'error'));
  const c: any = comp;
  if (c.escrow_competition_id) redirect(path(`Competition already linked to escrow #${c.escrow_competition_id}.`, 'error'));
  const frequency = c.frequency === 'daily' ? 0 : 1;
  const entryFee = BigInt(String(c.entry_fee ?? '0'));
  const minStakeDecimal = decimalUsdcToBaseUnits(c.min_entry_stake);
  const maxStakeDecimal = decimalUsdcToBaseUnits(c.max_entry_stake);
  const isFlexible = maxStakeDecimal > minStakeDecimal && minStakeDecimal > 0n;
  const minStake = isFlexible ? minStakeDecimal : entryFee;
  const maxStake = isFlexible ? maxStakeDecimal : entryFee;
  const res = await dispatchAdminTxIntent({
    kind: 'escrow_create_competition',
    requestedBy: { userId: profile.id, role: profile.role as any },
    competitionId,
    competitionName: c.name,
    frequency,
    entryFeeBaseUnits: entryFee.toString(),
    minEntryStakeBaseUnits: minStake.toString(),
    maxEntryStakeBaseUnits: maxStake.toString(),
    maxParticipants: Number(c.max_participants ?? 0),
    registrationOpensAt: c.registration_opens_at,
    registrationClosesAt: c.registration_closes_at,
    competitionStartsAt: c.competition_starts_at,
    competitionEndsAt: c.competition_ends_at,
    reason: 'admin_create_competition_on_escrow',
  });
  if (!res.ok || !res.intent) redirect(path(`Tx intent not created: ${res.error ?? 'unknown error'}`, 'error'));
  await audit(profile.id, profile.role as AppRole, res.created ? 'tx_intent.create_competition' : 'tx_intent.create_competition_duplicate', res.intent.id, { competitionId, intentId: res.intent.id, idempotencyKey: res.intent.idempotency_key, status: res.intent.status, created: !!res.created });
  revalidatePath('/admin/competitions'); revalidatePath('/admin/tx-intents');
  redirect(txPath(res.created ? `Competition-create intent created (status: ${res.intent.status}). No tx broadcast by app.` : `Existing competition-create intent reused (status: ${res.intent.status}). No duplicate created.`));
}

export async function createFundPrizePoolIntentAction(formData: FormData): Promise<void> {
  const { profile } = await requireAdminProfile();
  const fin = authorizeFinancialAdmin({ actorRole: profile.role as AppRole });
  if (!fin.allowed) redirect(path(fin.reason ?? 'Not authorized.', 'error'));
  const competitionId = s(formData, 'competitionId');
  const amountRaw = s(formData, 'amountBaseUnits');
  if (!isUuid(competitionId) || !/^\d+$/.test(amountRaw) || BigInt(amountRaw) <= 0n) redirect(path('Valid competition and positive base-unit amount required.', 'error'));
  const service = serviceOrRedirect();
  const { data: comp } = await service.from('competitions').select('id, escrow_competition_id, status').eq('id', competitionId).maybeSingle();
  const c: any = comp;
  if (!c?.escrow_competition_id) redirect(path('Link competition to escrow before funding.', 'error'));
  if (c.status === 'settled' || c.status === 'cancelled') redirect(path(`Cannot fund a ${c.status} competition.`, 'error'));
  const res = await dispatchAdminTxIntent({
    kind: 'escrow_fund_prize_pool',
    requestedBy: { userId: profile.id, role: profile.role as any },
    competitionId,
    escrowCompetitionId: String(c.escrow_competition_id),
    amountBaseUnits: amountRaw,
    reason: 'admin_fund_prize_pool',
  });
  if (!res.ok || !res.intent) redirect(path(`Funding intent not created: ${res.error ?? 'unknown error'}`, 'error'));
  await audit(profile.id, profile.role as AppRole, res.created ? 'tx_intent.fund_prize_pool' : 'tx_intent.fund_prize_pool_duplicate', res.intent.id, { competitionId, amountBaseUnits: amountRaw, intentId: res.intent.id, status: res.intent.status, created: !!res.created });
  revalidatePath('/admin/competitions'); revalidatePath('/admin/tx-intents');
  redirect(txPath(res.created ? `Funding intent created (status: ${res.intent.status}).` : `Existing funding intent reused (status: ${res.intent.status}).`));
}

export async function createSettleCompetitionIntentAction(formData: FormData): Promise<void> {
  const { profile } = await requireAdminProfile();
  const fin = authorizeFinancialAdmin({ actorRole: profile.role as AppRole });
  if (!fin.allowed) redirect(path(fin.reason ?? 'Not authorized.', 'error'));
  if (profile.role !== 'super_admin') {
    redirect(path('Super admin privileges are required to initiate settlement intents.', 'error'));
  }
  const competitionId = s(formData, 'competitionId');
  if (!isUuid(competitionId)) redirect(path('Invalid competition id.', 'error'));
  const service = serviceOrRedirect();
  const { data: comp } = await service.from('competitions').select('id, escrow_competition_id, status, winner_selection_mode').eq('id', competitionId).maybeSingle();
  const c: any = comp;
  if (!c?.escrow_competition_id) redirect(path('Competition must be linked to escrow before settlement intent.', 'error'));
  if (c.status !== 'completed') redirect(path('Competition must be completed before settlement intent creation.', 'error'));
  if (c.winner_selection_mode === 'admin_selected') {
    const { count } = await (service.from('competition_winner_approvals' as any) as any).select('id', { count: 'exact', head: true }).eq('competition_id', competitionId).eq('status', 'approved');
    if (!count || count < 1) redirect(path('Admin-selected winners must be approved before settlement intent.', 'error'));
  }
  const planRes = await prepareEscrowSettlementForCompetition(competitionId);
  if (!planRes.ok) redirect(path(planRes.error, 'error'));
  const { plan, escrowCompetitionId } = planRes;
  if (!escrowCompetitionId) redirect(path('Escrow competition id missing.', 'error'));
  // freeze/validate plan deterministically
  if (plan.winners.length !== plan.amounts.length || plan.winners.length === 0) redirect(path('Settlement plan invalid.', 'error'));
  const res = await dispatchAdminTxIntent({
    kind: 'escrow_settle_competition',
    requestedBy: { userId: profile.id, role: profile.role as any },
    competitionId,
    escrowCompetitionId: escrowCompetitionId.toString(),
    winners: plan.winners as string[],
    winnerAmountsBaseUnits: plan.amounts.map((a) => a.toString()),
    cutoffTieCount: plan.cutoffTieCount,
    resultHash: plan.resultHash,
    reason: 'admin_settle_competition',
  });
  if (!res.ok || !res.intent) redirect(path(`Settlement intent not created: ${res.error ?? 'unknown error'}`, 'error'));
  await audit(profile.id, profile.role as AppRole, res.created ? 'tx_intent.settle_competition' : 'tx_intent.settle_competition_duplicate', res.intent.id, { competitionId, resultHash: plan.resultHash, winners: plan.winners.length, total: plan.totalDistributableBaseUnits.toString(), intentId: res.intent.id, status: res.intent.status, created: !!res.created });
  revalidatePath('/admin/competitions'); revalidatePath('/admin/tx-intents');
  redirect(txPath(res.created ? `Settlement intent created (status: ${res.intent.status}).` : `Existing settlement intent reused (status: ${res.intent.status}).`));
}

export async function createCancelCompetitionIntentAction(formData: FormData): Promise<void> {
  const { profile } = await requireAdminProfile();
  const fin = authorizeFinancialAdmin({ actorRole: profile.role as AppRole });
  if (!fin.allowed) redirect(path(fin.reason ?? 'Not authorized.', 'error'));
  const competitionId = s(formData, 'competitionId');
  const confirmation = s(formData, 'confirmation');
  if (!isUuid(competitionId)) redirect(path('Invalid competition id.', 'error'));
  if (confirmation !== 'CANCEL') redirect(path('Type CANCEL to confirm.', 'error'));
  const service = serviceOrRedirect();
  const { data: comp } = await service.from('competitions').select('id, escrow_competition_id, status, is_settled').eq('id', competitionId).maybeSingle();
  const c: any = comp;
  if (!c?.escrow_competition_id) redirect(path('Competition not linked to escrow; no on-chain cancel intent needed.', 'error'));
  if (c.is_settled || c.status === 'settled') redirect(path('Settled competitions cannot be cancelled.', 'error'));
  const res = await dispatchAdminTxIntent({
    kind: 'escrow_cancel_competition',
    requestedBy: { userId: profile.id, role: profile.role as any },
    competitionId,
    escrowCompetitionId: String(c.escrow_competition_id),
    reason: 'admin_cancel_competition',
  });
  if (!res.ok || !res.intent) redirect(path(`Cancel intent not created: ${res.error ?? 'unknown error'}`, 'error'));
  await audit(profile.id, profile.role as AppRole, res.created ? 'tx_intent.cancel_competition' : 'tx_intent.cancel_competition_duplicate', res.intent.id, { competitionId, escrowCompetitionId: String(c.escrow_competition_id), intentId: res.intent.id, status: res.intent.status, created: !!res.created });
  revalidatePath('/admin/competitions'); revalidatePath('/admin/tx-intents');
  redirect(txPath(res.created ? `Cancel intent created (status: ${res.intent.status}). Contract cancel unlocks user-claimed refunds (no platform fee on cancel); no tx broadcast by app.` : `Existing cancel intent reused (status: ${res.intent.status}).`));
}

export async function createClaimPlatformFeeIntentAction(formData: FormData): Promise<void> {
  const { profile } = await requireAdminProfile();
  const fin = authorizeFinancialAdmin({ actorRole: profile.role as AppRole });
  if (!fin.allowed) redirect(path(fin.reason ?? 'Not authorized.', 'error'));
  const competitionId = s(formData, 'competitionId');
  if (!isUuid(competitionId)) redirect(path('Invalid competition id.', 'error'));
  const service = serviceOrRedirect();
  const { data: comp } = await service.from('competitions').select('id, escrow_competition_id, status').eq('id', competitionId).maybeSingle();
  const c: any = comp;
  if (!c?.escrow_competition_id) redirect(path('Competition must be linked to escrow.', 'error'));
  if (c.status !== 'settled') redirect(path('Platform fee can only be claimed after verified settlement.', 'error'));
  const res = await dispatchAdminTxIntent({
    kind: 'escrow_claim_platform_fee',
    requestedBy: { userId: profile.id, role: profile.role as any },
    competitionId,
    escrowCompetitionId: String(c.escrow_competition_id),
    reason: 'admin_claim_platform_fee',
  });
  if (!res.ok || !res.intent) redirect(path(`Fee-claim intent not created: ${res.error ?? 'unknown error'}`, 'error'));
  await audit(profile.id, profile.role as AppRole, res.created ? 'tx_intent.claim_platform_fee' : 'tx_intent.claim_platform_fee_duplicate', res.intent.id, { competitionId, escrowCompetitionId: String(c.escrow_competition_id), intentId: res.intent.id, status: res.intent.status, created: !!res.created });
  revalidatePath('/admin/competitions'); revalidatePath('/admin/tx-intents');
  redirect(txPath(res.created ? `Platform-fee claim intent created (status: ${res.intent.status}).` : `Existing platform-fee claim intent reused (status: ${res.intent.status}).`));
}

export async function requeueRetryableTxIntentAction(formData: FormData): Promise<void> {
  const { profile } = await requireAdminProfile();
  const fin = authorizeFinancialAdmin({ actorRole: profile.role as AppRole });
  if (!fin.allowed) redirect(txPath(fin.reason ?? 'Not authorized.', 'error'));
  const intentId = s(formData, 'intentId');
  if (!isUuid(intentId)) redirect(txPath('Invalid intent id.', 'error'));
  const res = await requeueRetryableAdminTxIntent({
    intentId,
    requestedBy: { userId: profile.id, role: profile.role as any },
  });
  if (!res.ok || !res.intent) {
    redirect(txPath(`Intent not requeued: ${res.error ?? 'unknown error'}`, 'error'));
  }
  await audit(profile.id, profile.role as AppRole, 'tx_intent.requeue_retryable', res.intent.id, {
    intentId: res.intent.id,
    idempotencyKey: res.intent.idempotency_key,
    status: res.intent.status,
  });
  revalidatePath('/admin/tx-intents');
  redirect(txPath(`Retryable intent requeued (status: ${res.intent.status}). No tx broadcast by app; worker will reprocess.`));
}

export async function enqueueWithdrawalIntentAction(formData: FormData): Promise<void> {
  const { profile } = await requireAdminProfile();
  const fin = authorizeFinancialAdmin({ actorRole: profile.role as AppRole });
  if (!fin.allowed) redirect(txPath(fin.reason ?? 'Not authorized.', 'error'));
  const withdrawalId = s(formData, 'withdrawalId');
  if (!isUuid(withdrawalId)) redirect(txPath('Invalid withdrawal id.', 'error'));
  const res = await enqueueTreasuryWithdrawalIntent({
    withdrawalId,
    actorUserId: profile.id,
    actorRole: profile.role === 'super_admin' ? 'super_admin' : 'admin',
  });
  if (!res.ok || !res.intent) {
    redirect(txPath(`Withdrawal intent not queued: ${res.error ?? 'unknown error'}`, 'error'));
  }
  await audit(
    profile.id,
    profile.role as AppRole,
    res.created ? 'tx_intent.withdrawal_enqueued' : 'tx_intent.withdrawal_duplicate',
    res.intent.id,
    { withdrawalId, intentId: res.intent.id, status: res.intent.status, created: !!res.created }
  );
  revalidatePath('/admin/financials');
  revalidatePath('/admin/tx-intents');
  redirect(txPath(res.created ? 'Withdrawal intent queued for isolated treasury signer. No transaction has been broadcast yet.' : 'Existing withdrawal intent reused.'));
}
