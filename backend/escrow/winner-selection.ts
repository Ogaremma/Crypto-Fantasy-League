import 'server-only';

import { randomUUID } from 'node:crypto';
import { getAddress, isAddress } from 'viem';
import { getSupabaseServiceClient } from '@backend/supabase/server';
import {
  buildAdminSelectedSettlementPlan,
  type EscrowSettlementPlan,
} from '@backend/escrow/settlement';
import type { AdminPrizeContribution } from '@/lib/prize-pool';
import { safeParseBigInt } from '@/lib/formatters';

type ServiceClient = ReturnType<typeof getSupabaseServiceClient>;

export type WinnerSelectionMode = 'automatic' | 'admin_selected';

export interface SettlementFundingSnapshot {
  scoringVersion: string;
  totalParticipantCount: number;
  participantGrossBaseUnits: bigint;
  adminContributions: AdminPrizeContribution[];
  walletByUser: Map<string, `0x${string}`>;
  rankedUserIds: string[];
}

export interface ApprovedWinnerRecord {
  approvalBatchId: string;
  userId: string;
  winnerAddress: `0x${string}`;
  rank: number;
  amountBaseUnits: bigint;
}

export function parseWinnerSelectionMode(value: unknown): WinnerSelectionMode {
  return value === 'admin_selected' ? 'admin_selected' : 'automatic';
}

/**
 * Loads the finalized funding inputs (participants, stakes, verified admin contributions) used by both
 * approval and settlement preparation so the two always agree on the same pool math.
 */
export async function loadSettlementFundingSnapshot(
  service: ServiceClient,
  competitionId: string
): Promise<{ ok: true; snapshot: SettlementFundingSnapshot } | { ok: false; error: string }> {
  const { data: compRow, error: compErr } = await service
    .from('competitions')
    .select('id, scoring_version, entry_fee, escrow_competition_id')
    .eq('id', competitionId)
    .maybeSingle();
  if (compErr || !compRow) {
    return { ok: false, error: compErr?.message || 'Competition not found.' };
  }
  const comp = compRow as { id: string; scoring_version?: string | null; entry_fee: number | string; escrow_competition_id?: string | number | null };

  const { data: scoreRows, error: scoreErr } = await (service.from('competition_scores' as any) as any)
    .select('user_id, entry_id, rank, total_score')
    .eq('competition_id', competitionId)
    .order('rank', { ascending: true });
  if (scoreErr) return { ok: false, error: scoreErr.message };

  const scores = (scoreRows ?? []) as Array<{
    user_id: string;
    entry_id: string;
    rank: number;
    total_score: number;
  }>;
  if (scores.length === 0) {
    return { ok: false, error: 'No finalized competition_scores found; run scoring first.' };
  }
  const cap = Math.max(1, Math.floor(scores.length / 2));
  if (scores.some((s, i) => !Number.isSafeInteger(s.rank) || s.rank < 1 ||
      (i < cap ? s.rank !== i + 1 : s.rank <= cap))) {
    return { ok: false, error: 'Missing or tied paid ranks require resolution before approval.' };
  }

  const { data: walletRows } = await service
    .from('wallet_accounts')
    .select('user_id, address, chain_id')
    .in(
      'user_id',
      scores.map((s) => s.user_id)
    )
    .eq('status', 'ready');
  const walletByUser = new Map<string, `0x${string}`>();
  for (const w of (walletRows ?? []) as Array<{ user_id: string; address: string | null; chain_id: number }>) {
    if (w.chain_id === 84532 && w.address && isAddress(w.address)) walletByUser.set(w.user_id, getAddress(w.address));
  }
  const missing = scores.filter((s) => !walletByUser.has(s.user_id));
  if (missing.length > 0) {
    return {
      ok: false,
      error: `${missing.length} ranked participant(s) are missing a provisioned Base Sepolia wallet address.`,
    };
  }

  const { data: entries, error: entryError, count } = await service.from('entries')
    .select('id, user_id, entry_stake, status', { count: 'exact' }).eq('competition_id', competitionId).in('status', ['pending','confirmed']);
  if (entryError || !entries || count !== scores.length || entries.length !== count ||
      entries.some(e => e.status !== 'confirmed') ||
      new Set(scores.map(s => s.entry_id)).size !== count) {
    return { ok: false, error: 'Every confirmed entry must have exactly one finalized score.' };
  }
  const byEntry = new Map(entries.map(e => [e.id, e]));
  let participantGrossBaseUnits = 0n;
  for (const s of scores) {
    const entry = byEntry.get(s.entry_id);
    if (!entry || entry.user_id !== s.user_id || !/^\d+$/.test(String(entry.entry_stake)) ||
        (typeof entry.entry_stake === 'number' && !Number.isSafeInteger(entry.entry_stake))) {
      return { ok: false, error: 'Invalid confirmed entry or stake.' };
    }
    participantGrossBaseUnits += BigInt(String(entry.entry_stake));
  }

  const { data: contribRows, error: fundingError, count: fundingCount } = await (service.from('competition_admin_contributions' as any) as any)
    .select('amount_base_units, admin_wallet_address, tx_hash, chain_id, verification_status, confirmations, journal_entry_id, escrow_competition_id', { count: 'exact' })
    .eq('competition_id', competitionId)
    .eq('verification_status', 'verified_onchain');
  if (fundingError) return { ok: false, error: fundingError.message };
  if (!contribRows || fundingCount !== contribRows.length || contribRows.some((row: {
    amount_base_units: string | number; confirmations: number; journal_entry_id: string | null; escrow_competition_id: string | number | null;
  }) => !Number.isSafeInteger(row.confirmations) || row.confirmations < 12 ||
      (comp.escrow_competition_id != null && (!row.journal_entry_id || String(row.escrow_competition_id) !== String(comp.escrow_competition_id))) ||
      !/^[1-9]\d*$/.test(String(row.amount_base_units)) ||
      (typeof row.amount_base_units === 'number' && !Number.isSafeInteger(row.amount_base_units)))) {
    return { ok: false, error: 'Incomplete funding evidence. Reconcile contributions before approval.' };
  }
  const adminContributions = (
    (contribRows ?? []) as Array<{
      amount_base_units: string | number;
      admin_wallet_address: string;
      tx_hash: string | null;
      chain_id: number;
      verification_status: 'verified_onchain';
    }>
  ).map((c) => ({
    amountUsdcBaseUnits: safeParseBigInt(c.amount_base_units),
    adminWalletAddress: getAddress(c.admin_wallet_address) as `0x${string}`,
    txHash: c.tx_hash as `0x${string}` | null,
    chainId: c.chain_id,
    verificationStatus: 'verified_onchain' as const,
  }));

  return {
    ok: true,
    snapshot: {
      scoringVersion: comp.scoring_version || 'pct_change_v1',
      totalParticipantCount: scores.length,
      participantGrossBaseUnits,
      adminContributions,
      walletByUser,
      rankedUserIds: scores.map((s) => s.user_id),
    },
  };
}

export async function loadLatestApprovedWinners(
  service: ServiceClient,
  competitionId: string
): Promise<{ ok: true; batchId: string; winners: ApprovedWinnerRecord[] } | { ok: false; error: string }> {
  const { data, error } = await (service.from('competition_winner_approvals' as any) as any)
    .select('approval_batch_id, user_id, winner_address, rank, amount_base_units, created_at')
    .eq('competition_id', competitionId)
    .eq('status', 'approved')
    .order('created_at', { ascending: false });
  if (error) return { ok: false, error: error.message };

  const rows = (data ?? []) as Array<{
    approval_batch_id: string;
    user_id: string;
    winner_address: string;
    rank: number;
    amount_base_units: string | number;
  }>;
  if (rows.length === 0) {
    return { ok: false, error: 'No approved winners found for this admin-selected competition.' };
  }
  const batchId = rows[0].approval_batch_id;
  if (rows.some(r => r.approval_batch_id !== batchId ||
      (typeof r.amount_base_units === 'number' && !Number.isSafeInteger(r.amount_base_units)))) {
    return { ok: false, error: 'Ambiguous approval batch or imprecise payout amount.' };
  }
  const winners = rows
    .sort((a, b) => a.rank - b.rank)
    .map((r) => ({
      approvalBatchId: r.approval_batch_id,
      userId: r.user_id,
      winnerAddress: getAddress(r.winner_address),
      rank: r.rank,
      amountBaseUnits: safeParseBigInt(r.amount_base_units),
    }));
  return { ok: true, batchId, winners };
}

/**
 * Replaces any prior approvals with a new auditable batch. Amounts are snapshotted from the same
 * plan builder used at settlement so funding cannot silently drift between approval and settlement.
 */
export async function approveAdminSelectedWinners(
  input: {
    competitionId: string;
    approvedByUserId: string;
    note?: string | null;
    winners: ReadonlyArray<{ userId: string; amountBaseUnits: bigint }>;
  },
  service: ServiceClient
): Promise<{ ok: true; batchId: string; plan: EscrowSettlementPlan } | { ok: false; error: string }> {
  const { data: compRow, error: compErr } = await service
    .from('competitions')
    .select('*')
    .eq('id', input.competitionId)
    .maybeSingle();
  if (compErr || !compRow) return { ok: false, error: compErr?.message || 'Competition not found.' };
  const comp = compRow as { id: string; status: string; winner_selection_mode?: string | null };
  if (parseWinnerSelectionMode(comp.winner_selection_mode) !== 'admin_selected') {
    return { ok: false, error: 'This competition uses automatic winner selection; switch its mode before approving winners.' };
  }
  if (comp.status !== 'completed') {
    return { ok: false, error: `Winners can only be approved once the competition is completed (current: ${comp.status}).` };
  }
  if (input.winners.length === 0) {
    return { ok: false, error: 'Select at least one winner to approve.' };
  }

  const funding = await loadSettlementFundingSnapshot(service, input.competitionId);
  if (!funding.ok) return funding;
  const { snapshot } = funding;

  const seen = new Set<string>();
  const selected: Array<{ userId: string; walletAddress: `0x${string}`; amountBaseUnits: bigint }> = [];
  for (const w of input.winners) {
    if (seen.has(w.userId)) return { ok: false, error: 'Duplicate winner selected.' };
    seen.add(w.userId);
    const wallet = snapshot.walletByUser.get(w.userId);
    if (!wallet) {
      return { ok: false, error: 'Every approved winner must be a finalized participant with a provisioned wallet.' };
    }
    if (snapshot.rankedUserIds[selected.length] !== w.userId) {
      return { ok: false, error: 'Select the highest-ranked participants in finalized rank order.' };
    }
    selected.push({ userId: w.userId, walletAddress: wallet, amountBaseUnits: w.amountBaseUnits });
  }

  const batchId = randomUUID();
  let plan: EscrowSettlementPlan;
  try {
    plan = buildAdminSelectedSettlementPlan({
      competitionId: input.competitionId,
      scoringVersion: snapshot.scoringVersion,
      approvalBatchId: batchId,
      totalParticipantCount: snapshot.totalParticipantCount,
      participantGrossBaseUnits: snapshot.participantGrossBaseUnits,
      adminContributions: snapshot.adminContributions,
      selected,
    });
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Unable to build approval plan.' };
  }

  const note = input.note?.trim() ? input.note.trim().slice(0, 500) : null;
  const { error: insertErr } = await (service.rpc as any)('replace_competition_winner_approvals', {
    p_competition_id: input.competitionId,
    p_batch_id: batchId,
    p_approved_by: input.approvedByUserId,
    p_note: note,
    p_winners: selected.map((w,i) => ({userId:w.userId,walletAddress:w.walletAddress,amountBaseUnits:plan.amounts[i].toString()})),
  });
  if (insertErr) return { ok: false, error: `Failed to persist winner approvals: ${insertErr.message}` };

  return { ok: true, batchId, plan };
}
