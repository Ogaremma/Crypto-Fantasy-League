import Link from 'next/link';
import { getAdminCompetitions, getAdminCompetitionParticipantOptions } from '@backend/admin/data';
import { getConfiguredEscrowAddress } from '@backend/escrow/client';
import { isPaidUsdcEntryEnabled } from '@backend/escrow/competition-entry';
import { BASE_SEPOLIA_CHAIN_ID } from '@/lib/custodial-usdc';
import { getMinDepositConfirmations } from '@/lib/config';
import {
  approveCompetitionWinnersAction,
  cancelCompetitionAction,
  createCompetitionAction,
  linkEscrowCompetitionAction,
  setCompetitionPausedAction,
  setCompetitionPublishedAction,
  setWinnerSelectionModeAction,
  transitionCompetitionStatusAction,
  updateCompetitionAction,
  verifyAdminPrizeFundingAction,
  verifyEscrowLifecycleTxAction,
  verifyEscrowSettlementAction,
} from '@backend/admin/actions';
import {
  createEscrowCompetitionIntentAction,
  createFundPrizePoolIntentAction,
  createSettleCompetitionIntentAction,
  createCancelCompetitionIntentAction,
  createClaimPlatformFeeIntentAction,
} from '@backend/admin/tx-intent-actions';
import { isLocalControlPlaneEnabled } from '@backend/signing/control-plane';
import {
  AdminEmptyState,
  AdminNotice,
  AdminPageHeader,
  AdminServiceNotice,
  StatusPill,
  formatAdminDate,
  formatUsdcBaseUnits,
} from '@/components/admin/admin-ui';

function statusTone(status: string): 'success' | 'warning' | 'danger' | 'neutral' | 'primary' {
  if (status === 'in_progress' || status === 'registration_open') return 'primary';
  if (status === 'paused') return 'warning';
  if (status === 'cancelled') return 'danger';
  if (status === 'completed' || status === 'settled') return 'success';
  return 'neutral';
}

function localInputValue(date: Date): string {
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}
function isoToLocalInput(iso: string): string {
  return localInputValue(new Date(iso));
}

// 'settled' is intentionally excluded from raw status dropdown — requires verified on-chain CompetitionSettled proof.
const STATUS_OPTIONS = ['upcoming', 'registration_open', 'registration_closed', 'in_progress', 'completed', 'cancelled', 'paused'] as const;

export default async function AdminCompetitionsPage({
  searchParams,
}: {
  searchParams: Promise<{ message?: string; tone?: string }>;
}) {
  const sp = await searchParams;
  const { competitions, error } = await getAdminCompetitions();
  const pendingApprovalIds = competitions
    .filter(
      (c) =>
        c.status === 'completed' &&
        (c as unknown as { winner_selection_mode?: string | null }).winner_selection_mode === 'admin_selected'
    )
    .map((c) => c.id);
  const participantOptions = await getAdminCompetitionParticipantOptions(pendingApprovalIds);
  const escrowAddress = getConfiguredEscrowAddress();
  const minConfirmations = getMinDepositConfirmations();
  const paidEntryEnabled = isPaidUsdcEntryEnabled();
  const localControlPlaneEnabled = isLocalControlPlaneEnabled();
  const now = new Date();
  const registrationOpens = localInputValue(new Date(now.getTime() + 60 * 60_000));
  const registrationCloses = localInputValue(new Date(now.getTime() + 24 * 60 * 60_000));
  const competitionStarts = localInputValue(new Date(now.getTime() + 25 * 60 * 60_000));
  const competitionEnds = localInputValue(new Date(now.getTime() + 49 * 60 * 60_000));

  return (
    <div className="space-y-8">
      <AdminPageHeader
        title="Competitions"
        description="Create draft competitions, control publication, pause/cancel, run validated status transitions, and verify Base Sepolia CompetitionEscrow transactions. Paid USDC self-serve entry remains disabled."
      />

      <section className="rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] px-4 py-3 text-xs text-[var(--color-text-secondary)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-[var(--color-text-primary)]">
              Base Sepolia CompetitionEscrow (Chain ID {BASE_SEPOLIA_CHAIN_ID}):
            </span>
            {escrowAddress ? (
              <a
                href={`https://sepolia.basescan.org/address/${escrowAddress}`}
                target="_blank"
                rel="noreferrer"
                className="font-mono text-[var(--color-accent)] hover:underline"
              >
                {escrowAddress} ↗
              </a>
            ) : (
              <span className="font-mono text-[var(--color-text-muted)]">Not configured</span>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill label={`≥${minConfirmations} confs required`} tone="primary" />
            <StatusPill label={paidEntryEnabled ? 'Paid Entry Enabled' : 'Paid USDC Entry Disabled'} tone={paidEntryEnabled ? 'warning' : 'success'} />
          </div>
        </div>
      </section>

      <AdminNotice message={sp.message} tone={sp.tone} />
      {error ? <AdminServiceNotice error={error} /> : null}

      <details className="card overflow-hidden">
        <summary className="cursor-pointer list-none px-4 py-4 font-semibold marker:hidden sm:px-6 sm:py-5">
          <span>Create competition</span>
          <span className="mt-1 block text-xs font-normal text-[var(--color-text-tertiary)] sm:ml-2 sm:mt-0 sm:inline sm:text-sm">Draft only — nothing is published automatically.</span>
        </summary>
        <form action={createCompetitionAction} className="grid gap-4 border-t border-[var(--color-border)] p-4 sm:gap-5 sm:p-6 lg:grid-cols-2">
          <div className="lg:col-span-2">
            <label htmlFor="competition-name" className="label">Competition name</label>
            <input id="competition-name" name="name" required minLength={3} maxLength={80} placeholder="Weekend Momentum Cup" className="input" />
          </div>
          <div className="lg:col-span-2">
            <label htmlFor="competition-description" className="label">Description (optional)</label>
            <textarea id="competition-description" name="description" maxLength={500} className="input" rows={2} placeholder="Short public description" />
          </div>
          <div>
            <label htmlFor="competition-frequency" className="label">Frequency</label>
            <select id="competition-frequency" name="frequency" className="input" defaultValue="weekly">
              <option value="weekly">Weekly</option>
              <option value="daily">Daily</option>
            </select>
          </div>
          <div>
            <label htmlFor="competition-winner-mode" className="label">Winner selection</label>
            <select id="competition-winner-mode" name="winnerSelectionMode" className="input" defaultValue="admin_selected">
              <option value="admin_selected">Admin-selected (explicit approval)</option>
            </select>
            <p className="mt-1.5 text-xs text-[var(--color-text-muted)]">Admin-selected requires approving winners after the competition completes.</p>
          </div>
          <div>
            <label htmlFor="competition-entry-fee" className="label">Entry fee (USDC)</label>
            <input id="competition-entry-fee" name="entryFee" required inputMode="decimal" placeholder="0 for free entry" defaultValue="0" className="input" />
            <p className="mt-1.5 text-xs text-[var(--color-text-muted)]">Stored as base units. No payment is collected by this action.</p>
          </div>
          <div>
            <label htmlFor="competition-max-participants" className="label">Maximum participants</label>
            <input id="competition-max-participants" name="maxParticipants" type="number" required min={2} max={100000} defaultValue={100} className="input" />
          </div>
          <div>
            <label htmlFor="competition-registration-opens" className="label">Registration opens (local time; stored as UTC)</label>
            <input id="competition-registration-opens" name="registrationOpensAt" type="datetime-local" required defaultValue={registrationOpens} className="input" />
          </div>
          <div>
            <label htmlFor="competition-registration-closes" className="label">Registration closes (local time; stored as UTC)</label>
            <input id="competition-registration-closes" name="registrationClosesAt" type="datetime-local" required defaultValue={registrationCloses} className="input" />
          </div>
          <div>
            <label htmlFor="competition-starts" className="label">Competition starts (local time; stored as UTC)</label>
            <input id="competition-starts" name="competitionStartsAt" type="datetime-local" required defaultValue={competitionStarts} className="input" />
          </div>
          <div>
            <label htmlFor="competition-ends" className="label">Competition ends (local time; stored as UTC)</label>
            <input id="competition-ends" name="competitionEndsAt" type="datetime-local" required defaultValue={competitionEnds} className="input" />
          </div>
          <div className="flex flex-col gap-3 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 lg:col-span-2">
            <p className="text-sm leading-relaxed text-[var(--color-text-secondary)]">Publishing is a separate action. Paid entry is blocked from real confirmation until payment verification exists.</p>
            <button type="submit" className="btn-primary w-full shrink-0 sm:w-auto">Create draft</button>
          </div>
        </form>
      </details>

      <section className="card overflow-hidden">
        <div className="border-b border-[var(--color-border)] px-4 py-4 sm:px-6 sm:py-5">
          <h2 className="section-title">Competition records</h2>
          <p className="mt-1 text-sm leading-relaxed text-[var(--color-text-tertiary)]">Edit only while upcoming + unpublished. Status transitions are DB-validated.</p>
        </div>
        {competitions.length === 0 ? (
          <div className="p-6"><AdminEmptyState title="No competitions yet" description="Create the first competition draft. It will remain hidden until you publish it." /></div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead className="bg-[var(--color-bg-secondary)] text-left text-[var(--color-text-tertiary)]">
                <tr>
                  <th className="px-6 py-3 font-medium">Competition</th>
                  <th className="px-6 py-3 font-medium">Schedule</th>
                  <th className="px-6 py-3 font-medium">Participants</th>
                  <th className="px-6 py-3 font-medium">State</th>
                  <th className="px-6 py-3 font-medium">Controls</th>
                </tr>
              </thead>
              <tbody>
                {competitions.map((competition) => {
                  const terminal = ['completed', 'settled', 'cancelled'].includes(competition.status);
                  const isPaused = competition.status === 'paused';
                  const canEdit = competition.status === 'upcoming' && !competition.is_published;
                  return (
                    <tr key={competition.id} className="border-t border-[var(--color-border)] align-top">
                      <td className="px-6 py-4">
                        <div className="font-medium text-[var(--color-text-primary)]">{competition.name}</div>
                        <div className="mt-1 text-xs text-[var(--color-text-muted)]">
                          {competition.frequency} · {formatUsdcBaseUnits(String(competition.entry_fee))} USDC · {competition.id.slice(0, 8)}
                          {(competition as unknown as { escrow_competition_id?: string | number | null }).escrow_competition_id
                            ? ` · Escrow #${(competition as unknown as { escrow_competition_id?: string | number | null }).escrow_competition_id}`
                            : ' · Unlinked'}
                          {BigInt(competition.prize_pool || '0') > 0n
                            ? ` · Net Pool ${formatUsdcBaseUnits(String(competition.prize_pool))} USDC`
                            : ''}
                          {' · '}
                          {(competition as unknown as { winner_selection_mode?: string | null }).winner_selection_mode === 'admin_selected'
                            ? 'Admin-selected winners'
                            : 'Automatic winners'}
                        </div>
                        {competition.description ? <div className="mt-2 text-xs text-[var(--color-text-secondary)] max-w-md">{competition.description}</div> : null}
                        {canEdit ? (
                          <details className="mt-3">
                            <summary className="cursor-pointer text-xs text-[var(--color-accent)]">Edit details</summary>
                            <form action={updateCompetitionAction} className="mt-2 grid gap-2 rounded-lg border border-[var(--color-border)] p-3 bg-[var(--color-bg-secondary)]">
                              <input type="hidden" name="competitionId" value={competition.id} />
                              <input name="name" defaultValue={competition.name} required minLength={3} maxLength={80} className="input text-xs" />
                              <textarea name="description" defaultValue={competition.description ?? ''} maxLength={500} className="input text-xs" rows={2} />
                              <div className="grid grid-cols-2 gap-2">
                                <select name="frequency" defaultValue={competition.frequency} className="input text-xs"><option value="weekly">weekly</option><option value="daily">daily</option></select>
                                <input type="hidden" name="winnerSelectionMode" value="admin_selected" />
                                <input name="entryFee" defaultValue={(Number(competition.entry_fee) / 1_000_000).toString()} className="input text-xs" />
                                <input name="maxParticipants" type="number" min={2} defaultValue={competition.max_participants ?? 100} className="input text-xs" />
                                <div />
                                <label className="text-[10px] text-[var(--color-text-muted)]">Reg opens<input name="registrationOpensAt" type="datetime-local" defaultValue={isoToLocalInput(competition.registration_opens_at)} className="input text-xs mt-1" /></label>
                                <label className="text-[10px] text-[var(--color-text-muted)]">Reg closes<input name="registrationClosesAt" type="datetime-local" defaultValue={isoToLocalInput(competition.registration_closes_at)} className="input text-xs mt-1" /></label>
                                <label className="text-[10px] text-[var(--color-text-muted)]">Starts<input name="competitionStartsAt" type="datetime-local" defaultValue={isoToLocalInput(competition.competition_starts_at)} className="input text-xs mt-1" /></label>
                                <label className="text-[10px] text-[var(--color-text-muted)]">Ends<input name="competitionEndsAt" type="datetime-local" defaultValue={isoToLocalInput(competition.competition_ends_at)} className="input text-xs mt-1" /></label>
                              </div>
                              <button type="submit" className="btn-outline btn-sm justify-self-start">Save</button>
                            </form>
                          </details>
                        ) : null}
                      </td>
                      <td className="px-6 py-4 text-[var(--color-text-secondary)]">
                        <div>Reg: {formatAdminDate(competition.registration_opens_at)}</div>
                        <div className="mt-1">Close: {formatAdminDate(competition.registration_closes_at)}</div>
                        <div className="mt-1">Start: {formatAdminDate(competition.competition_starts_at)}</div>
                        <div className="mt-1">End: {formatAdminDate(competition.competition_ends_at)}</div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="font-medium text-[var(--color-text-primary)]">{competition.current_participants}{competition.max_participants ? ` / ${competition.max_participants}` : ''}</div>
                        <div className="mt-1.5 flex flex-wrap gap-2 text-xs">
                          <Link href={`/competitions/${competition.id}`} className="text-[var(--color-accent)] hover:underline">
                            Participants ↗
                          </Link>
                          <Link href={`/leaderboard?competitionId=${competition.id}`} className="text-[var(--color-accent)] hover:underline">
                            Results ↗
                          </Link>
                        </div>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex flex-wrap gap-2">
                          <StatusPill label={competition.status.replaceAll('_', ' ')} tone={statusTone(competition.status)} />
                          <StatusPill label={competition.is_published ? 'published' : 'draft'} tone={competition.is_published ? 'success' : 'neutral'} />
                        </div>
                        {competition.is_settled ? <div className="mt-2 text-xs text-[var(--color-text-muted)]">Settled flag set.</div> : null}
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex flex-col gap-2 min-w-[220px]">
                          {!terminal && competition.status !== 'paused' ? (
                            <form action={setCompetitionPublishedAction} className="flex items-center gap-2">
                              <input type="hidden" name="competitionId" value={competition.id} />
                              <input type="hidden" name="publish" value={competition.is_published ? 'false' : 'true'} />
                              <button type="submit" className="btn-outline btn-sm">{competition.is_published ? 'Unpublish' : 'Publish'}</button>
                            </form>
                          ) : null}

                          {!terminal ? (
                            <form action={setCompetitionPausedAction}>
                              <input type="hidden" name="competitionId" value={competition.id} />
                              <input type="hidden" name="pause" value={isPaused ? 'false' : 'true'} />
                              <button type="submit" className="btn-outline btn-sm">{isPaused ? 'Resume' : 'Pause'}</button>
                            </form>
                          ) : null}

                          {competition.status !== 'settled' && competition.status !== 'cancelled' && (competition as { winner_selection_mode?: string }).winner_selection_mode === 'automatic' ? (
                            <form action={setWinnerSelectionModeAction} className="flex items-center gap-2">
                              <input type="hidden" name="competitionId" value={competition.id} />
                              <input type="hidden" name="winnerSelectionMode" value="admin_selected" />
                              <button type="submit" className="btn-outline btn-sm">Require ranked approval</button>
                            </form>
                          ) : null}

                          <form action={transitionCompetitionStatusAction} className="flex items-center gap-2">
                            <input type="hidden" name="competitionId" value={competition.id} />
                            <select name="status" defaultValue={competition.status} className="input py-1.5 text-xs" aria-label={`Set status for ${competition.name}`}>
                              {STATUS_OPTIONS.map((s) => <option key={s} value={s}>{s.replaceAll('_', ' ')}</option>)}
                            </select>
                            <button type="submit" className="btn-outline btn-sm">Set</button>
                          </form>

                          {!competition.is_settled && competition.status !== 'cancelled' ? (
                            <form action={cancelCompetitionAction} className="flex items-center gap-2">
                              <input type="hidden" name="competitionId" value={competition.id} />
                              <input name="confirmation" required placeholder="Type CANCEL" aria-label={`Type CANCEL to cancel ${competition.name}`} className="input w-28 px-2 py-1.5 text-xs" />
                              <button type="submit" className="btn-destructive btn-sm">Cancel</button>
                            </form>
                          ) : null}

                          {competition.status === 'completed' &&
                          (competition as unknown as { winner_selection_mode?: string | null }).winner_selection_mode === 'admin_selected' ? (
                            <details className="rounded-lg border border-[var(--color-accent)]/40 bg-[var(--color-bg-secondary)] p-2.5 text-xs" open={(participantOptions.get(competition.id) ?? []).every((p) => !p.approved)}>
                              <summary className="cursor-pointer font-medium text-[var(--color-text-primary)]">
                                Approve admin-selected winners
                              </summary>
                              <form action={approveCompetitionWinnersAction} className="mt-2.5 space-y-2">
                                <input type="hidden" name="competitionId" value={competition.id} />
                                {(participantOptions.get(competition.id) ?? []).length === 0 ? (
                                  <p className="text-[var(--color-text-muted)]">Finalized ranked participants will appear here after scoring.</p>
                                ) : (
                                  <div className="max-h-48 space-y-1 overflow-y-auto rounded border border-[var(--color-border)] p-2">
                                    {(participantOptions.get(competition.id) ?? []).map((p, i, rows) => (
                                      <div key={p.userId} className="flex items-center gap-2 text-[11px]">
                                        <input type="checkbox" name="winnerUserIds" value={p.userId} aria-label={`Approve rank ${p.rank}`} disabled={!p.walletAddress || i >= Math.max(1, Math.floor(rows.length / 2))} defaultChecked={p.approved} />
                                        <span className="font-medium">#{p.rank} {p.displayName}</span>
                                        <span className="text-[var(--color-text-muted)]">score {p.totalScore}</span>
                                        {!p.walletAddress ? <span className="text-[var(--color-danger)]">no wallet</span> : null}
                                        {i < Math.max(1, Math.floor(rows.length / 2)) && <input name={`payout_${p.userId}`} required inputMode="decimal" aria-label={`Rank ${p.rank} USDC payout`} placeholder="USDC" className="input max-w-28 py-1" />}
                                      </div>
                                    ))}
                                  </div>
                                )}
                                <input name="approvalNote" maxLength={500} placeholder="Optional approval note (audited)" className="input py-1 text-[11px]" />
                                <p className="text-[10px] text-[var(--color-text-muted)]">Select the top half in rank order. Enter decreasing USDC amounts totaling the entire pool after the 5% fee. Preparing settlement locks the approved batch.</p>
                                <button type="submit" className="btn-primary btn-sm">Approve winners</button>
                              </form>
                            </details>
                          ) : null}

                          {localControlPlaneEnabled ? (
                            <details className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-2.5 text-xs">
                              <summary className="cursor-pointer font-medium text-[var(--color-text-primary)]">
                                On-chain control plane (local Anvil only)
                              </summary>
                              <div className="mt-2.5 space-y-2.5">
                                <p className="text-[11px] leading-relaxed text-[var(--color-text-muted)]">Creates tx-intent records only (no app-side broadcast/signing). Worker executes only on local Anvil when explicitly run.</p>
                                <div className="flex flex-wrap gap-1.5">
                                  <form action={createEscrowCompetitionIntentAction}><input type="hidden" name="competitionId" value={competition.id} /><button type="submit" className="btn-outline btn-sm">Escrow-create intent</button></form>
                                  <form action={createSettleCompetitionIntentAction}><input type="hidden" name="competitionId" value={competition.id} /><button type="submit" className="btn-outline btn-sm">Settlement intent</button></form>
                                  <form action={createClaimPlatformFeeIntentAction}><input type="hidden" name="competitionId" value={competition.id} /><button type="submit" className="btn-outline btn-sm">Fee-claim intent</button></form>
                                </div>
                                <form action={createFundPrizePoolIntentAction} className="flex gap-1.5 items-center">
                                  <input type="hidden" name="competitionId" value={competition.id} />
                                  <input name="amountBaseUnits" placeholder="USDC base units" className="input py-1 text-[11px] font-mono" inputMode="numeric" />
                                  <button type="submit" className="btn-outline btn-sm shrink-0">Fund intent</button>
                                </form>
                                <form action={createCancelCompetitionIntentAction} className="flex gap-1.5 items-center border-t border-[var(--color-border)] pt-2">
                                  <input type="hidden" name="competitionId" value={competition.id} />
                                  <input name="confirmation" placeholder="Type CANCEL" className="input py-1 text-[11px] max-w-[140px]" />
                                  <button type="submit" className="btn-danger btn-sm shrink-0">Cancel intent</button>
                                </form>
                                <Link href="/admin/tx-intents" className="text-[11px] text-[var(--color-accent)] hover:underline">Open tx intent dashboard ↗</Link>
                              </div>
                            </details>
                          ) : null}

                          <details className="rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-2.5 text-xs">
                            <summary className="cursor-pointer font-medium text-[var(--color-text-primary)]">
                              Base Sepolia Escrow Verification
                            </summary>
                            <div className="mt-2.5 space-y-2.5">
                              <form action={linkEscrowCompetitionAction} className="space-y-1">
                                <input type="hidden" name="competitionId" value={competition.id} />
                                <label className="block text-[10px] font-medium text-[var(--color-text-tertiary)]">
                                  Link CompetitionCreated Tx (&ge;12 confs)
                                </label>
                                <div className="flex gap-1.5">
                                  <input name="txHash" placeholder="0x... tx hash" className="input py-1 text-[11px] font-mono" required />
                                  <button type="submit" className="btn-outline btn-sm shrink-0">Link</button>
                                </div>
                              </form>

                              <form action={verifyAdminPrizeFundingAction} className="space-y-1">
                                <input type="hidden" name="competitionId" value={competition.id} />
                                <label className="block text-[10px] font-medium text-[var(--color-text-tertiary)]">
                                  Verify Admin Prize Funding Tx (5% combined gross)
                                </label>
                                <div className="flex gap-1.5">
                                  <input name="txHash" placeholder="0x... AdminPrizeContributed tx" className="input py-1 text-[11px] font-mono" required />
                                  <button type="submit" className="btn-outline btn-sm shrink-0">Verify Fund</button>
                                </div>
                              </form>

                              {competition.status === 'completed' ? (
                                <form action={verifyEscrowSettlementAction} className="space-y-1">
                                  <input type="hidden" name="competitionId" value={competition.id} />
                                  <label className="block text-[10px] font-medium text-[var(--color-text-tertiary)]">
                                    Verify CompetitionSettled Tx (checks resultHash)
                                  </label>
                                  <div className="flex gap-1.5">
                                    <input name="txHash" placeholder="0x... settleCompetition tx" className="input py-1 text-[11px] font-mono" required />
                                    <button type="submit" className="btn-primary btn-sm shrink-0">Verify Settle</button>
                                  </div>
                                </form>
                              ) : null}

                              <form action={verifyEscrowLifecycleTxAction} className="space-y-1">
                                <input type="hidden" name="competitionId" value={competition.id} />
                                <label className="block text-[10px] font-medium text-[var(--color-text-tertiary)]">
                                  Verify Cancel / Claim / Fee Tx
                                </label>
                                <div className="flex gap-1.5">
                                  <select name="expectedType" className="input w-24 py-1 text-[11px]">
                                    <option value="cancel">Cancel</option>
                                    <option value="fee_claim">Fee Claim</option>
                                    <option value="prize_claim">Prize Claim</option>
                                    <option value="refund">Refund</option>
                                  </select>
                                  <input name="txHash" placeholder="0x... tx" className="input py-1 text-[11px] font-mono" required />
                                  <button type="submit" className="btn-outline btn-sm shrink-0">Verify</button>
                                </div>
                              </form>
                            </div>
                          </details>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-5 text-sm text-[var(--color-text-tertiary)]">
        <h2 className="font-semibold text-[var(--color-text-primary)]">Operational guardrails</h2>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          <li>Publishing controls public visibility only.</li>
          <li>Pause/unpublish/cancel do not confirm any USDC payment.</li>
          <li>Status transitions are validated server-side and by DB trigger.</li>
          <li>Paid USDC self-serve entry remains disabled until all integration checks and operator authorization pass.</li>
        </ul>
      </section>
    </div>
  );
}
