'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { ThemeToggleCompact } from '@/components/theme-toggle';
import { AccountNav } from '@/components/account-nav';
import { AccountSettings } from '@/components/account-settings';
import { cn } from '@/lib/utils';
import { isDemoMode } from '@/lib/config';

export default function SettingsPage() {
  const [isHydrated, setIsHydrated] = useState(false);
  const [username, setUsername] = useState('Demo Trader');
  const [email, setEmail] = useState('demo@cryptofantasyleague.com');
  const [notifications, setNotifications] = useState(true);
  const [emailUpdates, setEmailUpdates] = useState(false);
  const [autoTheme, setAutoTheme] = useState(true);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  useEffect(() => {
    setIsHydrated(true);
    if (typeof window !== 'undefined') {
      const stored = localStorage.getItem('demo-settings');
      if (stored) {
        try {
          const parsed = JSON.parse(stored);
          setUsername(parsed.username || 'Demo Trader');
          setEmail(parsed.email || 'demo@cryptofantasyleague.com');
          setNotifications(parsed.notifications ?? true);
          setEmailUpdates(parsed.emailUpdates ?? false);
          setAutoTheme(parsed.autoTheme ?? true);
        } catch {
          // Ignore parse errors
        }
      }
    }
  }, []);

  const handleSave = () => {
    if (!isHydrated) return;
    const settings = {
      username,
      email,
      notifications,
      emailUpdates,
      autoTheme,
    };
    localStorage.setItem('demo-settings', JSON.stringify(settings));
    setSavedMessage('Settings saved successfully!');
    setTimeout(() => setSavedMessage(null), 3000);
  };

  const handleClearData = () => {
    if (confirm('This will clear all your demo data (squad, settings, entries). This cannot be undone.')) {
      localStorage.removeItem('demo-squad');
      localStorage.removeItem('demo-settings');
      alert('Demo data cleared. Refresh the page to start fresh.');
      window.location.reload();
    }
  };

  if (!isHydrated) {
    return (
      <div className="min-h-screen bg-[var(--color-bg-primary)]">
        <header className="sticky top-0 z-50 glass border-b border-[var(--color-border)]">
          <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
            <div className="flex h-16 items-center justify-between">
              <Link href="/" className="flex items-center gap-3" aria-label="Crypto Fantasy League Home">
                <svg className="h-9 w-9" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                  <circle cx="16" cy="16" r="14" stroke="currentColor" strokeWidth="2"/>
                  <path d="M16 8L22 14V22L16 28L10 22V14L16 8Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/>
                  <path d="M16 14V22" stroke="currentColor" strokeWidth="2"/>
                  <path d="M10 14L16 22" stroke="currentColor" strokeWidth="2"/>
                  <path d="M22 14L16 22" stroke="currentColor" strokeWidth="2"/>
                </svg>
                <span className="font-bold text-xl tracking-tight">Crypto Fantasy League</span>
              </Link>
              <div className="flex items-center gap-3">
                <ThemeToggleCompact />
                <AccountNav />
              </div>
            </div>
          </div>
        </header>
        <main className="flex-1 flex items-center justify-center">
          <div className="animate-pulse space-y-4 w-96">
            <div className="h-8 bg-[var(--color-bg-tertiary)] rounded-xl"></div>
            <div className="h-8 bg-[var(--color-bg-tertiary)] rounded-xl w-3/4"></div>
            <div className="h-8 bg-[var(--color-bg-tertiary)] rounded-xl w-1/2"></div>
          </div>
        </main>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[var(--color-bg-primary)]">
      <header className="sticky top-0 z-50 glass border-b border-[var(--color-border)]">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex h-16 items-center justify-between">
            <Link href="/" className="flex items-center gap-3" aria-label="Crypto Fantasy League Home">
              <svg className="h-9 w-9" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <circle cx="16" cy="16" r="14" stroke="currentColor" strokeWidth="2"/>
                <path d="M16 8L22 14V22L16 28L10 22V14L16 8Z" stroke="currentColor" strokeWidth="2" strokeLinejoin="round"/>
                <path d="M16 14V22" stroke="currentColor" strokeWidth="2"/>
                <path d="M10 14L16 22" stroke="currentColor" strokeWidth="2"/>
                <path d="M22 14L16 22" stroke="currentColor" strokeWidth="2"/>
              </svg>
              <span className="font-bold text-xl tracking-tight">Crypto Fantasy League</span>
            </Link>

            <nav className="hidden md:flex items-center gap-6">
              <Link href="/dashboard" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Dashboard</Link>
              <Link href="/competitions" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Competitions</Link>
              <Link href="/build-squad" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Build Squad</Link>
              <Link href="/leaderboard" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">Leaderboard</Link>
              <Link href="/entries" className="text-sm font-medium text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] transition-colors">My Entries</Link>
              <Link href="/settings" className="text-sm font-medium text-[var(--color-text-primary)] font-semibold">Settings</Link>
            </nav>

            <div className="flex items-center gap-3">
              <ThemeToggleCompact />
              <div className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[var(--color-accent-muted)] text-[var(--color-accent)] text-xs font-medium">
                DEMO MODE
              </div>
              <AccountNav />
            </div>
          </div>
        </div>
      </header>

      <main className="pt-8 pb-16">
        <div className="mx-auto max-w-3xl px-4 sm:px-6 lg:px-8">
          <div className="mb-8">
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[var(--color-text-primary)] mb-2">Settings</h1>
            <p className="text-[var(--color-text-secondary)]">Manage your account, preferences, and demo data</p>
          </div>

          {/* Demo Notice */}
          <div className="card-glass border-[var(--color-warning)] p-4 mb-8">
            <div className="flex items-start gap-3">
              <svg className="flex-shrink-0 w-5 h-5 text-[var(--color-warning)] mt-0.5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
              <div className="text-sm text-[var(--color-text-secondary)]">
                <strong className="text-[var(--color-warning)]">Demo Mode:</strong> Settings are stored locally in your browser only. No data is sent to any server.
              </div>
            </div>
          </div>

          <div className="mb-8">
            <AccountSettings />
          </div>

          {savedMessage && (
            <div className="mb-6 animate-slide-down card-glass border-[var(--color-positive)] p-4 text-[var(--color-positive)]">
              {savedMessage}
            </div>
          )}

          <div className="space-y-8">
            {/* Profile Section */}
            <section className="card-glass p-6">
              <h2 className="text-xl font-semibold text-[var(--color-text-primary)] mb-6 flex items-center gap-2">
                <svg className="w-6 h-6 text-[var(--color-accent)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" /></svg>
                Profile
              </h2>
              <div className="grid sm:grid-cols-2 gap-6">
                <div className="space-y-1.5">
                  <label className="label">Display Name</label>
                  <input
                    type="text"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    className="input"
                    placeholder="Enter your display name"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="label">Email (Demo)</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="input"
                    placeholder="demo@cryptofantasyleague.com"
                    disabled
                  />
                  <p className="text-xs text-[var(--color-text-muted)]">Email is for demo purposes only</p>
                </div>
              </div>
              <div className="mt-6 flex gap-3">
                <button onClick={handleSave} className="btn-primary">Save Changes</button>
              </div>
            </section>

            {/* Appearance Section */}
            <section className="card-glass p-6">
              <h2 className="text-xl font-semibold text-[var(--color-text-primary)] mb-6 flex items-center gap-2">
                <svg className="w-6 h-6 text-[var(--color-accent)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M12 9a3 3 0 00-3 3v2a3 3 0 006 0v-2a3 3 0 00-3-3z" /></svg>
                Appearance
              </h2>
              <div className="space-y-6">
                <ThemeToggleCompact />
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-medium text-[var(--color-text-primary)]">Auto Theme (System)</h3>
                    <p className="text-sm text-[var(--color-text-tertiary)]">Follow system light/dark preference</p>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoTheme}
                      onChange={(e) => setAutoTheme(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className={cn(
                      'w-11 h-6 rounded-full bg-[var(--color-border)] peer-focus:ring-2 peer-focus:ring-[var(--color-accent)] peer-focus:ring-offset-2 peer-focus:ring-offset-[var(--color-bg-primary)] transition-colors after:content[""] after:absolute after:top-[2px] after:left-[2px] after:w-5 after:h-5 after:rounded-full after:bg-white after:shadow-lg after:transition-transform peer-checked:translate-x-5 peer-checked:bg-[var(--color-accent)]'
                    )} />
                  </label>
                </div>
              </div>
            </section>

            {/* Notifications Section */}
            <section className="card-glass p-6">
              <h2 className="text-xl font-semibold text-[var(--color-text-primary)] mb-6 flex items-center gap-2">
                <svg className="w-6 h-6 text-[var(--color-accent)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" /></svg>
                Notifications
              </h2>
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-medium text-[var(--color-text-primary)]">Push Notifications</h3>
                    <p className="text-sm text-[var(--color-text-tertiary)]">Receive updates about competitions and results</p>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={notifications}
                      onChange={(e) => setNotifications(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className={cn(
                      'w-11 h-6 rounded-full bg-[var(--color-border)] peer-focus:ring-2 peer-focus:ring-[var(--color-accent)] peer-focus:ring-offset-2 peer-focus:ring-offset-[var(--color-bg-primary)] transition-colors after:content[""] after:absolute after:top-[2px] after:left-[2px] after:w-5 after:h-5 after:rounded-full after:bg-white after:shadow-lg after:transition-transform peer-checked:translate-x-5 peer-checked:bg-[var(--color-accent)]'
                    )} />
                  </label>
                </div>
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-medium text-[var(--color-text-primary)]">Email Updates</h3>
                    <p className="text-sm text-[var(--color-text-tertiary)]">Receive weekly digest and announcements</p>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      checked={emailUpdates}
                      onChange={(e) => setEmailUpdates(e.target.checked)}
                      className="sr-only peer"
                    />
                    <div className={cn(
                      'w-11 h-6 rounded-full bg-[var(--color-border)] peer-focus:ring-2 peer-focus:ring-[var(--color-accent)] peer-focus:ring-offset-2 peer-focus:ring-offset-[var(--color-bg-primary)] transition-colors after:content[""] after:absolute after:top-[2px] after:left-[2px] after:w-5 after:h-5 after:rounded-full after:bg-white after:shadow-lg after:transition-transform peer-checked:translate-x-5 peer-checked:bg-[var(--color-accent)]'
                    )} />
                  </label>
                </div>
              </div>
            </section>

            {/* Data Management Section */}
            <section className="card-glass p-6 border-[var(--color-negative)]">
              <h2 className="text-xl font-semibold text-[var(--color-text-primary)] mb-6 flex items-center gap-2">
                <svg className="w-6 h-6 text-[var(--color-negative)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                Data Management (Demo)
              </h2>
              <div className="space-y-4">
                <div className="p-4 rounded-xl bg-[var(--color-bg-secondary)]">
                  <div className="flex items-center justify-between mb-2">
                    <div>
                      <h3 className="font-medium text-[var(--color-text-primary)]">Clear Demo Data</h3>
                      <p className="text-sm text-[var(--color-text-tertiary)]">Remove all locally stored demo data (squad, settings, entries)</p>
                    </div>
                    <button
                      onClick={handleClearData}
                      className="btn-destructive btn-sm"
                    >
                      Clear All Data
                    </button>
                  </div>
                </div>
                <div className="text-sm text-[var(--color-text-muted)]">
                  <p>All demo data is stored locally in your browser's localStorage. No data is sent to any server.</p>
                  <p className="mt-1">Clearing data will reset your squad, settings, and entries to defaults.</p>
                </div>
              </div>
            </section>

            {/* About Section */}
            <section className="card-glass p-6">
              <h2 className="text-xl font-semibold text-[var(--color-text-primary)] mb-6 flex items-center gap-2">
                <svg className="w-6 h-6 text-[var(--color-accent)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                About
              </h2>
              <div className="space-y-4 text-[var(--color-text-secondary)]">
                <div className="flex justify-between">
                  <span>Application</span>
                  <span className="font-mono text-[var(--color-text-primary)]">Crypto Fantasy League</span>
                </div>
                <div className="flex justify-between">
                  <span>Version</span>
                  <span className="font-mono text-[var(--color-text-primary)]">0.1.0 (Demo)</span>
                </div>
                <div className="flex justify-between">
                  <span>Network</span>
                  <span className="font-mono text-[var(--color-text-primary)]">Base Sepolia (Testnet)</span>
                </div>
                <div className="flex justify-between">
                  <span>Demo Mode</span>
                  <span className={cn('font-mono', isDemoMode() ? 'text-[var(--color-warning)]' : 'text-[var(--color-text-primary)]')}>
                    {isDemoMode() ? 'Enabled' : 'Disabled'}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Data Storage</span>
                  <span className="font-mono text-[var(--color-text-primary)]">Local Browser Only</span>
                </div>
              </div>
            </section>

            {/* Links Section */}
            <section className="card-glass p-6">
              <h2 className="text-xl font-semibold text-[var(--color-text-primary)] mb-6 flex items-center gap-2">
                <svg className="w-6 h-6 text-[var(--color-accent)]" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l4-4a4 4 0 00-5.656-5.656l-1.1 1.1" /></svg>
                Links & Resources
              </h2>
              <div className="grid sm:grid-cols-2 gap-4">
                <Link href="/competitions" className="card-glass p-4 hover:bg-[var(--color-bg-tertiary)] transition-colors group">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-[var(--color-accent-muted)] flex items-center justify-center text-[var(--color-accent)]">
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                    </div>
                    <div>
                      <h3 className="font-medium text-[var(--color-text-primary)] group-hover:text-[var(--color-accent)] transition-colors">Competitions</h3>
                      <p className="text-sm text-[var(--color-text-tertiary)]">Browse daily and weekly competitions</p>
                    </div>
                  </div>
                </Link>
                <Link href="/build-squad" className="card-glass p-4 hover:bg-[var(--color-bg-tertiary)] transition-colors group">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-[var(--color-accent-muted)] flex items-center justify-center text-[var(--color-accent)]">
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" /></svg>
                    </div>
                    <div>
                      <h3 className="font-medium text-[var(--color-text-primary)] group-hover:text-[var(--color-accent)] transition-colors">Build Squad</h3>
                      <p className="text-sm text-[var(--color-text-tertiary)]">Create your fantasy crypto squad</p>
                    </div>
                  </div>
                </Link>
                <Link href="/leaderboard" className="card-glass p-4 hover:bg-[var(--color-bg-tertiary)] transition-colors group">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-[var(--color-accent-muted)] flex items-center justify-center text-[var(--color-accent)]">
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" /></svg>
                    </div>
                    <div>
                      <h3 className="font-medium text-[var(--color-text-primary)] group-hover:text-[var(--color-accent)] transition-colors">Leaderboard</h3>
                      <p className="text-sm text-[var(--color-text-tertiary)]">View top performers</p>
                    </div>
                  </div>
                </Link>
                <Link href="/prize-calculator" className="card-glass p-4 hover:bg-[var(--color-bg-tertiary)] transition-colors group">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-[var(--color-accent-muted)] flex items-center justify-center text-[var(--color-accent)]">
                      <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                    </div>
                    <div>
                      <h3 className="font-medium text-[var(--color-text-primary)] group-hover:text-[var(--color-accent)] transition-colors">Prize Calculator</h3>
                      <p className="text-sm text-[var(--color-text-tertiary)]">Calculate competition payouts</p>
                    </div>
                  </div>
                </Link>
              </div>
            </section>
          </div>
        </div>
      </main>

      <footer className="border-t border-[var(--color-border)] bg-[var(--color-bg-secondary)] py-8">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <p className="text-sm text-[var(--color-text-muted)]">
              Built on Base Sepolia. Not financial advice. Testnet only during development.
            </p>
            <div className="flex items-center gap-4">
              <ThemeToggleCompact />
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}