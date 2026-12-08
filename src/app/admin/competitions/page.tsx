import { getAdminCompetitions } from '@backend/admin/data';
import {
  cancelCompetitionAction,
  createCompetitionAction,
  setCompetitionPausedAction,
  setCompetitionPublishedAction,
  transitionCompetitionStatusAction,
  updateCompetitionAction,
} from '@backend/admin/actions';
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

const STATUS_OPTIONS = ['upcoming', 'registration_open', 'registration_closed', 'in_progress', 'completed', 'settled', 'cancelled', 'paused'] as const;

export default async function AdminCompetitionsPage({
  searchParams,
}: {
  searchParams: Promise<{ message?: string; tone?: string }>;
}) {
  const sp = await searchParams;
  const { competitions, error } = await getAdminCompetitions();
  const now = new Date();
  const registrationOpens = localInputValue(new Date(now.getTime() + 60 * 60_000));
  const registrationCloses = localInputValue(new Date(now.getTime() + 24 * 60 * 60_000));
  const competitionStarts = localInputValue(new Date(now.getTime() + 25 * 60 * 60_000));
  const competitionEnds = localInputValue(new Date(now.getTime() + 49 * 60 * 60_000));

  return (
    <div className="space-y-8">
      <AdminPageHeader
        title="Competitions"
        description="Create draft competitions, control publication, pause/cancel, and run validated status transitions. Entry payments, prize funding and settlement remain disabled."
      />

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
                        <div className="mt-1 text-xs text-[var(--color-text-muted)]">{competition.frequency} · {formatUsdcBaseUnits(competition.entry_fee)} USDC · {competition.id.slice(0, 8)}</div>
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
                        <div className="mt-1 text-xs text-[var(--color-text-muted)]">Public page shows participant list/status.</div>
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
          <li>Payments, prize funding and settlement remain disabled.</li>
        </ul>
      </section>
    </div>
  );
}
