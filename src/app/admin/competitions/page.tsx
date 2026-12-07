import { getAdminCompetitions } from '@backend/admin/data';
import {
  cancelCompetitionAction,
  createCompetitionAction,
  setCompetitionPausedAction,
  setCompetitionPublishedAction,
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
        description="Create draft competitions, control publication, pause operations and cancel safely. Entry payments, prize funding and settlement remain disabled in this build."
      />

      <AdminNotice message={sp.message} tone={sp.tone} />

      {error ? <AdminServiceNotice error={error} /> : null}

      <details className="card overflow-hidden">
        <summary className="cursor-pointer list-none px-6 py-5 font-semibold marker:hidden">
          Create competition
          <span className="ml-2 text-sm font-normal text-[var(--color-text-tertiary)]">
            Draft only — nothing is published automatically.
          </span>
        </summary>
        <form
          action={createCompetitionAction}
          className="grid gap-5 border-t border-[var(--color-border)] p-6 lg:grid-cols-2"
        >
          <div className="lg:col-span-2">
            <label htmlFor="competition-name" className="label">
              Competition name
            </label>
            <input
              id="competition-name"
              name="name"
              required
              minLength={3}
              maxLength={80}
              placeholder="Weekend Momentum Cup"
              className="input"
            />
          </div>

          <div>
            <label htmlFor="competition-frequency" className="label">
              Frequency
            </label>
            <select id="competition-frequency" name="frequency" className="input" defaultValue="weekly">
              <option value="weekly">Weekly</option>
              <option value="daily">Daily</option>
            </select>
          </div>

          <div>
            <label htmlFor="competition-entry-fee" className="label">
              Entry fee (USDC)
            </label>
            <input
              id="competition-entry-fee"
              name="entryFee"
              required
              inputMode="decimal"
              placeholder="10.00"
              className="input"
            />
            <p className="mt-1.5 text-xs text-[var(--color-text-muted)]">
              Stored as base units. No payment is collected by this action.
            </p>
          </div>

          <div>
            <label htmlFor="competition-max-participants" className="label">
              Maximum participants
            </label>
            <input
              id="competition-max-participants"
              name="maxParticipants"
              type="number"
              required
              min={2}
              max={100000}
              defaultValue={100}
              className="input"
            />
          </div>

          <div>
            <label htmlFor="registration-opens" className="label">
              Registration opens
            </label>
            <input
              id="registration-opens"
              name="registrationOpensAt"
              type="datetime-local"
              required
              defaultValue={registrationOpens}
              className="input"
            />
          </div>

          <div>
            <label htmlFor="registration-closes" className="label">
              Registration closes
            </label>
            <input
              id="registration-closes"
              name="registrationClosesAt"
              type="datetime-local"
              required
              defaultValue={registrationCloses}
              className="input"
            />
          </div>

          <div>
            <label htmlFor="competition-starts" className="label">
              Competition starts
            </label>
            <input
              id="competition-starts"
              name="competitionStartsAt"
              type="datetime-local"
              required
              defaultValue={competitionStarts}
              className="input"
            />
          </div>

          <div>
            <label htmlFor="competition-ends" className="label">
              Competition ends
            </label>
            <input
              id="competition-ends"
              name="competitionEndsAt"
              type="datetime-local"
              required
              defaultValue={competitionEnds}
              className="input"
            />
          </div>

          <div className="flex items-end justify-end lg:col-span-2">
            <button type="submit" className="btn-primary" disabled={Boolean(error)}>
              Create draft
            </button>
          </div>
        </form>
      </details>

      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Recent competitions</h2>
          <span className="text-sm text-[var(--color-text-tertiary)]">
            {competitions.length} record{competitions.length === 1 ? '' : 's'}
          </span>
        </div>

        {!error && competitions.length === 0 ? (
          <AdminEmptyState
            title="No competitions yet"
            description="Create a draft above. Drafts stay hidden from public pages until an administrator publishes them."
          />
        ) : null}

        {competitions.length > 0 ? (
          <div className="table-shell overflow-x-auto">
            <table className="w-full min-w-[980px] text-left text-sm">
              <thead className="border-b border-[var(--color-border)] bg-[var(--color-bg-secondary)] text-xs uppercase tracking-wide text-[var(--color-text-muted)]">
                <tr>
                  <th className="px-4 py-3 font-medium">Competition</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-4 py-3 font-medium">Visibility</th>
                  <th className="px-4 py-3 font-medium">Entry</th>
                  <th className="px-4 py-3 font-medium">Participants</th>
                  <th className="px-4 py-3 font-medium">Window</th>
                  <th className="px-4 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--color-border)]">
                {competitions.map((competition) => {
                  const terminal = ['completed', 'settled', 'cancelled'].includes(competition.status);
                  const isPaused = competition.status === 'paused';

                  return (
                    <tr key={competition.id} className="align-top">
                      <td className="px-4 py-4">
                        <p className="font-semibold">{competition.name}</p>
                        <p className="mt-1 text-xs capitalize text-[var(--color-text-tertiary)]">
                          {competition.frequency} · created {formatAdminDate(competition.created_at)}
                        </p>
                      </td>
                      <td className="px-4 py-4">
                        <StatusPill
                          label={competition.status.replaceAll('_', ' ')}
                          tone={statusTone(competition.status)}
                        />
                      </td>
                      <td className="px-4 py-4">
                        <StatusPill
                          label={competition.is_published ? 'Published' : 'Draft'}
                          tone={competition.is_published ? 'success' : 'neutral'}
                        />
                      </td>
                      <td className="px-4 py-4 font-mono tabular-nums">
                        {formatUsdcBaseUnits(competition.entry_fee)} USDC
                      </td>
                      <td className="px-4 py-4 font-mono tabular-nums">
                        {competition.current_participants}/{competition.max_participants}
                      </td>
                      <td className="px-4 py-4 text-xs leading-relaxed text-[var(--color-text-tertiary)]">
                        <p>Starts {formatAdminDate(competition.competition_starts_at)}</p>
                        <p>Ends {formatAdminDate(competition.competition_ends_at)}</p>
                      </td>
                      <td className="px-4 py-4">
                        <div className="flex flex-col items-end gap-2">
                          {!terminal ? (
                            <form action={setCompetitionPublishedAction}>
                              <input type="hidden" name="competitionId" value={competition.id} />
                              <input
                                type="hidden"
                                name="publish"
                                value={competition.is_published ? 'false' : 'true'}
                              />
                              <button type="submit" className="btn-outline btn-sm">
                                {competition.is_published ? 'Unpublish' : 'Publish'}
                              </button>
                            </form>
                          ) : null}

                          {!terminal ? (
                            <form action={setCompetitionPausedAction}>
                              <input type="hidden" name="competitionId" value={competition.id} />
                              <input type="hidden" name="pause" value={isPaused ? 'false' : 'true'} />
                              <button type="submit" className="btn-outline btn-sm">
                                {isPaused ? 'Resume' : 'Pause'}
                              </button>
                            </form>
                          ) : null}

                          {!competition.is_settled && competition.status !== 'cancelled' ? (
                            <form action={cancelCompetitionAction} className="flex items-center gap-2">
                              <input type="hidden" name="competitionId" value={competition.id} />
                              <input
                                name="confirmation"
                                required
                                placeholder="Type CANCEL"
                                aria-label={`Type CANCEL to cancel ${competition.name}`}
                                className="input w-28 px-2 py-1.5 text-xs"
                              />
                              <button type="submit" className="btn-destructive btn-sm">
                                Cancel
                              </button>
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
        ) : null}
      </section>

      <section className="rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-5 text-sm text-[var(--color-text-tertiary)]">
        <h2 className="font-semibold text-[var(--color-text-primary)]">Operational guardrails</h2>
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          <li>Publishing controls public visibility only.</li>
          <li>Pausing removes the competition from public view and blocks new operations.</li>
          <li>Cancelling is irreversible from this screen and hides the record.</li>
          <li>Payments, prize funding and settlement remain disabled.</li>
        </ul>
      </section>
    </div>
  );
}
