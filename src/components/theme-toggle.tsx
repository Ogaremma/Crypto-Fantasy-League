'use client';

import { useContext, useEffect, useState } from 'react';
import { ThemeContext } from './theme-provider';

export function useThemeSafe() {
  const [mounted, setMounted] = useState(false);
  const context = useContext(ThemeContext);

  useEffect(() => {
    setMounted(true);
  }, []);

  return {
    theme: context?.theme ?? ('dark' as const),
    setTheme: context?.setTheme ?? (() => undefined),
    mounted,
  };
}

const OPTIONS = [
  { value: 'light' as const, label: 'Light mode' },
  { value: 'system' as const, label: 'System preference' },
  { value: 'dark' as const, label: 'Dark mode' },
];

function ThemeIcon({ theme }: { theme: 'light' | 'dark' | 'system' }) {
  if (theme === 'light') {
    return (
      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <circle cx="12" cy="12" r="4" />
        <path strokeLinecap="round" d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.66 6.34l1.41-1.41" />
      </svg>
    );
  }

  if (theme === 'dark') {
    return (
      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" d="M20.5 14.4A8.5 8.5 0 019.6 3.5 8.5 8.5 0 1020.5 14.4z" />
      </svg>
    );
  }

  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
      <rect x="3" y="4" width="18" height="13" rx="2" />
      <path strokeLinecap="round" d="M8 21h8M12 17v4" />
    </svg>
  );
}

export function ThemeToggle() {
  const { theme, setTheme, mounted } = useThemeSafe();

  if (!mounted) {
    return <div className="h-9 w-[7.5rem]" aria-hidden="true" />;
  }

  return (
    <div
      className="inline-flex items-center rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-1"
      role="group"
      aria-label="Theme selection"
    >
      {OPTIONS.map((option) => (
        <button
          key={option.value}
          type="button"
          onClick={() => setTheme(option.value)}
          className={
            'inline-flex h-7 w-9 items-center justify-center rounded-lg transition-colors ' +
            (theme === option.value
              ? 'bg-[var(--color-accent)] text-[var(--color-bg-primary)]'
              : 'text-[var(--color-text-tertiary)] hover:bg-[var(--color-bg-tertiary)] hover:text-[var(--color-text-primary)]')
          }
          aria-label={option.label}
          title={option.label}
          aria-pressed={theme === option.value}
        >
          <ThemeIcon theme={option.value} />
        </button>
      ))}
    </div>
  );
}

export function ThemeToggleCompact() {
  const { theme, setTheme, mounted } = useThemeSafe();

  if (!mounted) {
    return <div className="h-10 w-10" aria-hidden="true" />;
  }

  const currentIndex = OPTIONS.findIndex((option) => option.value === theme);
  const next = OPTIONS[(currentIndex + 1) % OPTIONS.length];
  const current = OPTIONS[currentIndex] ?? OPTIONS[2];

  return (
    <button
      type="button"
      onClick={() => setTheme(next.value)}
      className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-bg-tertiary)] hover:text-[var(--color-text-primary)]"
      aria-label={`${current.label}. Switch to ${next.label.toLowerCase()}.`}
      title={current.label}
    >
      <ThemeIcon theme={theme} />
    </button>
  );
}
