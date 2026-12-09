'use client';

import { useEffect, useState } from 'react';
import { StatusPill } from '@/components/admin/admin-ui';
import { roleLabel } from '@shared/auth/roles';
import type { AdminUserSearchResult } from '@/app/api/admin/users/search/route';

export type SelectedAdminUser = AdminUserSearchResult;

export function UserSearchPicker({
  selectedUser,
  onSelect,
  label = 'Search user by username',
  placeholder = 'Type at least 2 characters (e.g. wisdom or Web3)...',
}: {
  selectedUser: SelectedAdminUser | null;
  onSelect: (_user: SelectedAdminUser | null) => void;
  label?: string;
  placeholder?: string;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SelectedAdminUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const trimmed = query.trim().replace(/^@+/, '');
    if (trimmed.length < 2) {
      setResults([]);
      setError(null);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/admin/users/search?q=${encodeURIComponent(trimmed)}`, {
          cache: 'no-store',
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json?.error || 'Search failed.');
        if (!cancelled) {
          setResults(Array.isArray(json.users) ? json.users : []);
        }
      } catch (err) {
        if (!cancelled) {
          setResults([]);
          setError(err instanceof Error ? err.message : 'Unable to search users.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query]);

  return (
    <div className="space-y-3">
      <div>
        <label htmlFor="admin-username-search" className="mb-1.5 block text-sm font-medium text-[var(--color-text-primary)]">
          {label}
        </label>
        <div className="flex items-center gap-2">
          <input
            id="admin-username-search"
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={placeholder}
            className="input flex-1 text-sm"
            autoComplete="off"
          />
          {selectedUser ? (
            <button
              type="button"
              onClick={() => {
                onSelect(null);
                setQuery('');
                setResults([]);
              }}
              className="btn-ghost btn-sm shrink-0"
            >
              Clear
            </button>
          ) : null}
        </div>
        <p className="mt-1 text-xs text-[var(--color-text-muted)]">
          Partial username and display-name matching. Email addresses are never exposed.
        </p>
      </div>

      {loading ? <p className="text-xs text-[var(--color-text-tertiary)]">Searching users...</p> : null}
      {error ? (
        <p className="text-xs text-[var(--color-negative)]" role="alert">
          {error}
        </p>
      ) : null}

      {!loading && results.length > 0 ? (
        <ul className="divide-y divide-[var(--color-border)] overflow-hidden rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-primary)]">
          {results.map((u) => {
            const isSelected = selectedUser?.selectionToken === u.selectionToken;
            return (
              <li key={u.selectionToken}>
                <button
                  type="button"
                  onClick={() => {
                    onSelect(u);
                    setResults([]);
                  }}
                  className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--color-bg-secondary)]"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[var(--color-text-primary)]">
                      {u.username ? `@${u.username}` : 'No username'}{' '}
                      {u.displayName ? (
                        <span className="font-normal text-[var(--color-text-secondary)]">· {u.displayName}</span>
                      ) : null}
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--color-text-tertiary)]">
                      FP Balance: <span className="font-mono">{u.fpBalance} FP</span>
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <StatusPill label={roleLabel(u.role)} tone="neutral" />
                    <StatusPill label={u.status} tone={u.status === 'active' ? 'success' : 'warning'} />
                    {isSelected ? <span className="text-xs font-medium text-[var(--color-accent)]">Selected</span> : null}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}

      {!loading && query.trim().replace(/^@+/, '').length >= 2 && results.length === 0 && !error && !selectedUser ? (
        <p className="text-xs text-[var(--color-text-tertiary)]">No matching accounts found.</p>
      ) : null}

      {selectedUser ? (
        <div className="rounded-xl border border-[var(--color-accent)] bg-[var(--color-bg-primary)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-sm font-semibold text-[var(--color-text-primary)]">
                {selectedUser.username ? `@${selectedUser.username}` : 'Unnamed account'}
                {selectedUser.displayName ? ` · ${selectedUser.displayName}` : ''}
              </p>
              <p className="mt-0.5 text-xs text-[var(--color-text-secondary)]">
                Current FP Balance: <span className="font-mono font-semibold">{selectedUser.fpBalance} FP</span>
              </p>
            </div>
            <div className="flex items-center gap-2">
              <StatusPill label={roleLabel(selectedUser.role)} tone="neutral" />
              <StatusPill label={selectedUser.status} tone={selectedUser.status === 'active' ? 'success' : 'warning'} />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
