'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';

export type GuideStep = {
  id: string;
  route: string;
  routeLabel: string;
  target: string;
  title: string;
  content: string;
};

const STORAGE_COMPLETED_KEY = 'cfl_tour_completed_v1';
const STORAGE_PENDING_KEY = 'cfl_tour_pending';
const STORAGE_ACTIVE_KEY = 'cfl_tour_active_v2';
const STORAGE_STEP_KEY = 'cfl_tour_step_v2';

export const GUIDE_STEPS: GuideStep[] = [
  {
    id: 'build-nav',
    route: '/dashboard',
    routeLabel: 'Dashboard',
    target: 'tour-build-squad',
    title: "Let's build your squad",
    content:
      'Start here to build your team: five coins, one from each tier, within a 500-point budget.',
  },
  {
    id: 'categories',
    route: '/build-squad',
    routeLabel: 'Squad Builder',
    target: 'tour-categories',
    title: 'Pick one coin from each tier',
    content:
      'The top 100 eligible coins are split into five tiers by market-cap rank (1–10, 11–20, 21–40, 41–70, 71–100). Open a tier and pick one coin. Stablecoins and wrapped duplicates are excluded.',
  },
  {
    id: 'budget',
    route: '/build-squad',
    routeLabel: 'Squad Builder',
    target: 'tour-budget',
    title: 'Stay within 500 points',
    content:
      'Each coin has a salary from 75 to 125 based on its tier and rank. The best coin in every tier costs more than 500 in total, so choose where to spend. This budget is separate from Performance Points and USDC.',
  },
  {
    id: 'captain',
    route: '/build-squad',
    routeLabel: 'Squad Builder',
    target: 'tour-captain-anchor',
    title: 'Choose your 2× captain',
    content:
      'All five coins score. Make one of them your captain to double its points.',
  },
  {
    id: 'review',
    route: '/build-squad',
    routeLabel: 'Squad Builder',
    target: 'tour-review',
    title: 'Review and save your squad',
    content:
      'Check that every tier is filled and your captain is set, then click Save Team before entering a competition. Your saved team is never overwritten by this guide.',
  },
  {
    id: 'compete',
    route: '/competitions',
    routeLabel: 'Competitions',
    target: 'tour-competitions',
    title: 'Enter competitions & climb the leaderboard',
    content:
      'Join an open weekly or daily competition to lock an immutable blind-draft squad snapshot, then track rankings on the leaderboard.',
  },
];

function getTarget(id: string): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  return document.getElementById(id);
}

export function markTourPending() {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(STORAGE_COMPLETED_KEY);
  window.localStorage.setItem(STORAGE_PENDING_KEY, '1');
}

export function markTourDone() {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_COMPLETED_KEY, '1');
  window.localStorage.removeItem(STORAGE_PENDING_KEY);
  window.localStorage.removeItem(STORAGE_ACTIVE_KEY);
  window.localStorage.removeItem(STORAGE_STEP_KEY);
}

export function clearTourActiveState() {
  if (typeof window === 'undefined') return;
  window.localStorage.removeItem(STORAGE_PENDING_KEY);
  window.localStorage.removeItem(STORAGE_ACTIVE_KEY);
  window.localStorage.removeItem(STORAGE_STEP_KEY);
}

export function shouldAutoStartTour(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.localStorage.getItem(STORAGE_PENDING_KEY) === '1' &&
    window.localStorage.getItem(STORAGE_COMPLETED_KEY) !== '1'
  );
}

function readPersistedStepIndex(): number {
  if (typeof window === 'undefined') return 0;
  const raw = Number(window.localStorage.getItem(STORAGE_STEP_KEY));
  if (Number.isInteger(raw) && raw >= 0 && raw < GUIDE_STEPS.length) return raw;
  return 0;
}

export function useOnboardingTour() {
  const replay = useCallback(() => {
    if (typeof window === 'undefined') return;
    window.localStorage.removeItem(STORAGE_COMPLETED_KEY);
    window.localStorage.setItem(STORAGE_PENDING_KEY, '1');
    window.localStorage.setItem(STORAGE_ACTIVE_KEY, '1');
    window.localStorage.setItem(STORAGE_STEP_KEY, '0');
    window.dispatchEvent(new Event('cfl-tour-start'));
  }, []);
  return { replay };
}

type SquadReviewMeta = {
  count: number;
  saved: boolean;
  valid: boolean;
};

export function OnboardingTour() {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<DOMRect | null>(null);
  const [searchingTarget, setSearchingTarget] = useState(false);
  const [targetNotFound, setTargetNotFound] = useState(false);
  const [squadMeta, setSquadMeta] = useState<SquadReviewMeta | null>(null);
  const [justSavedSquad, setJustSavedSquad] = useState(false);
  const [isMobileViewport, setIsMobileViewport] = useState(false);
  const scrolledStepRef = useRef<string | null>(null);

  const step = GUIDE_STEPS[stepIndex];
  const progress = useMemo(() => `${stepIndex + 1} / ${GUIDE_STEPS.length}`, [stepIndex]);

  const persistStep = useCallback((idx: number) => {
    setStepIndex(idx);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem(STORAGE_ACTIVE_KEY, '1');
      window.localStorage.setItem(STORAGE_STEP_KEY, String(idx));
    }
  }, []);

  const close = useCallback((finish = false) => {
    setOpen(false);
    setTargetRect(null);
    setSearchingTarget(false);
    setTargetNotFound(false);
    setJustSavedSquad(false);
    scrolledStepRef.current = null;
    if (finish) {
      markTourDone();
    } else {
      clearTourActiveState();
    }
  }, []);

  const readReviewMetaFromDom = useCallback(() => {
    const el = getTarget('tour-review');
    if (!el) {
      setSquadMeta(null);
      return;
    }
    const count = Number(el.getAttribute('data-squad-count') ?? '0');
    const saved = el.getAttribute('data-squad-saved') === 'true';
    const valid = el.getAttribute('data-squad-valid') === 'true';
    setSquadMeta({ count: Number.isFinite(count) ? count : 0, saved, valid });
  }, []);

  const measureTarget = useCallback(
    (allowScroll = false): boolean => {
      if (!open || !step) return false;
      if (pathname !== step.route) {
        setTargetRect(null);
        setTargetNotFound(false);
        return false;
      }
      const el = getTarget(step.target);
      if (!el) {
        setTargetRect(null);
        return false;
      }

      if (allowScroll && scrolledStepRef.current !== `${step.id}:${pathname}`) {
        scrolledStepRef.current = `${step.id}:${pathname}`;
        if (typeof el.scrollIntoView === 'function') {
          el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
        }
      }

      setTargetNotFound(false);
      setSearchingTarget(false);
      setTargetRect(el.getBoundingClientRect());
      if (step.id === 'review') readReviewMetaFromDom();
      return true;
    },
    [open, pathname, step, readReviewMetaFromDom]
  );

  // Resume active tour across page refreshes or auto-start on dashboard
  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (window.localStorage.getItem(STORAGE_COMPLETED_KEY) === '1') return;

    if (window.localStorage.getItem(STORAGE_ACTIVE_KEY) === '1') {
      const savedIdx = readPersistedStepIndex();
      setStepIndex(savedIdx);
      setOpen(true);
      return;
    }

    if (pathname === '/dashboard' && shouldAutoStartTour()) {
      window.localStorage.removeItem(STORAGE_PENDING_KEY);
      persistStep(0);
      setOpen(true);
    }
  }, [pathname, persistStep]);

  // Explicit replay event listener
  useEffect(() => {
    const onReplay = () => {
      if (typeof window === 'undefined') return;
      window.localStorage.removeItem(STORAGE_PENDING_KEY);
      scrolledStepRef.current = null;
      setJustSavedSquad(false);
      persistStep(0);
      setOpen(true);
      if (pathname !== GUIDE_STEPS[0].route) {
        router.push(GUIDE_STEPS[0].route);
      }
    };
    window.addEventListener('cfl-tour-start', onReplay);
    return () => window.removeEventListener('cfl-tour-start', onReplay);
  }, [pathname, persistStep, router]);

  // Listen for real squad save confirmation on Step 5
  useEffect(() => {
    const onSaved = () => {
      setJustSavedSquad(true);
      readReviewMetaFromDom();
    };
    window.addEventListener('cfl-squad-saved', onSaved);
    return () => window.removeEventListener('cfl-squad-saved', onSaved);
  }, [readReviewMetaFromDom]);

  // Navigate automatically when current step lives on another route
  useEffect(() => {
    if (!open || !step) return;
    if (pathname !== step.route) {
      setTargetRect(null);
      setTargetNotFound(false);
      setSearchingTarget(true);
      router.push(step.route);
    }
  }, [open, step, pathname, router]);

  // Observe DOM mutations & wait cleanly for client-rendered targets after route transitions
  useEffect(() => {
    if (!open || !step) return;
    const updateViewport = () => setIsMobileViewport(window.innerWidth < 640);
    updateViewport();

    if (pathname !== step.route) return;

    setSearchingTarget(true);
    setTargetNotFound(false);

    let settled = measureTarget(true);
    const observer = new MutationObserver(() => {
      if (measureTarget(!settled)) {
        settled = true;
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true });

    const retryInterval = window.setInterval(() => {
      if (measureTarget(!settled)) {
        settled = true;
      }
    }, 150);

    const giveUpTimer = window.setTimeout(() => {
      if (!measureTarget(false)) {
        setSearchingTarget(false);
        setTargetNotFound(true);
      }
    }, 2500);

    const onLayout = () => {
      updateViewport();
      measureTarget(false);
    };
    window.addEventListener('resize', onLayout);
    window.addEventListener('scroll', onLayout, true);

    return () => {
      observer.disconnect();
      window.clearInterval(retryInterval);
      window.clearTimeout(giveUpTimer);
      window.removeEventListener('resize', onLayout);
      window.removeEventListener('scroll', onLayout, true);
    };
  }, [open, step, pathname, measureTarget]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, close]);

  const goNext = useCallback(() => {
    if (stepIndex >= GUIDE_STEPS.length - 1) {
      close(true);
      return;
    }
    const nextIdx = stepIndex + 1;
    setJustSavedSquad(false);
    scrolledStepRef.current = null;
    persistStep(nextIdx);
    if (pathname !== GUIDE_STEPS[nextIdx].route) {
      router.push(GUIDE_STEPS[nextIdx].route);
    }
  }, [close, pathname, persistStep, router, stepIndex]);

  const goBack = useCallback(() => {
    if (stepIndex === 0) return;
    const prevIdx = stepIndex - 1;
    setJustSavedSquad(false);
    scrolledStepRef.current = null;
    persistStep(prevIdx);
    if (pathname !== GUIDE_STEPS[prevIdx].route) {
      router.push(GUIDE_STEPS[prevIdx].route);
    }
  }, [pathname, persistStep, router, stepIndex]);

  const handleFocusSaveButton = () => {
    const saveBtn = getTarget('tour-save-squad');
    if (saveBtn) {
      if (typeof saveBtn.scrollIntoView === 'function') {
        saveBtn.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'smooth' });
      }
      saveBtn.focus();
    }
  };

  if (!open || !step) return null;

  const tooltipStyle: React.CSSProperties = isMobileViewport
    ? { bottom: 16, left: 16, right: 16 }
    : targetRect
      ? {
          top: Math.min(window.innerHeight - 260, Math.max(16, targetRect.bottom + 14)),
          left: Math.min(window.innerWidth - 360, Math.max(16, targetRect.left)),
        }
      : { bottom: 24, right: 24 };

  return (
    <div aria-live="polite">
      {/* Non-blocking highlight ring so the user can interact directly with real controls (e.g. Save Squad) */}
      {targetRect && (
        <div
          data-testid="tour-highlight"
          className="pointer-events-none fixed z-[71] rounded-xl border-2 border-[var(--color-accent)] shadow-[0_0_0_9999px_rgba(0,0,0,0.42)] transition-all duration-200"
          style={{
            top: Math.max(4, targetRect.top - 6),
            left: Math.max(4, targetRect.left - 6),
            width: targetRect.width + 12,
            height: targetRect.height + 12,
          }}
        />
      )}

      <div
        className="fixed z-[72] w-auto rounded-2xl border border-[var(--color-border-strong)] bg-[var(--color-bg-primary)] p-4 shadow-2xl sm:w-[340px]"
        style={tooltipStyle}
        role="dialog"
        aria-label="Onboarding guide"
      >
        <div className="mb-2 flex items-center justify-between gap-3">
          <span className="text-xs font-semibold tracking-wide text-[var(--color-text-muted)]">
            GUIDE {progress}
          </span>
          <button
            type="button"
            onClick={() => close(false)}
            className="text-xs text-[var(--color-text-tertiary)] hover:text-[var(--color-text-primary)]"
          >
            Skip
          </button>
        </div>

        <h3 className="text-base font-semibold text-[var(--color-text-primary)]">{step.title}</h3>
        <p className="mt-1 text-sm leading-relaxed text-[var(--color-text-secondary)]">{step.content}</p>

        {/* Contextual real-squad guidance on Step 5 (Review & Save) */}
        {step.id === 'review' && pathname === step.route && !targetNotFound && squadMeta ? (
          <div className="mt-2.5 rounded-xl border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-2.5 text-xs">
            {justSavedSquad || (squadMeta.saved && squadMeta.count > 0) ? (
              <p className="font-medium text-[var(--color-positive)]">
                {justSavedSquad
                  ? 'Squad saved! You are ready to enter a competition.'
                  : `Saved lineup detected (${squadMeta.count} coin${squadMeta.count === 1 ? '' : 's'}). Edit anytime or continue.`}
              </p>
            ) : squadMeta.count === 0 ? (
              <p className="text-[var(--color-warning)]">
                No assets selected yet. Pick five eligible coins, one per tier, within 500 points and choose a 2× captain, then click Save Team.
              </p>
            ) : (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--color-text-secondary)]">
                  {squadMeta.count} coin{squadMeta.count === 1 ? '' : 's'} selected — save your lineup now.
                </span>
                <button
                  type="button"
                  onClick={handleFocusSaveButton}
                  className="shrink-0 font-semibold text-[var(--color-accent)] hover:underline"
                >
                  Save Squad
                </button>
              </div>
            )}
          </div>
        ) : null}

        {pathname !== step.route || searchingTarget ? (
          <p className="mt-2 text-xs text-[var(--color-text-muted)]">
            Opening {step.routeLabel}…
          </p>
        ) : null}

        {targetNotFound && pathname === step.route ? (
          <div className="mt-2.5 rounded-xl border border-[var(--color-warning)] bg-[var(--color-warning-bg)] p-2.5 text-xs text-[var(--color-text-secondary)]">
            <p>Could not locate this section yet (the page may still be loading or require sign-in).</p>
            <button
              type="button"
              onClick={() => {
                setTargetNotFound(false);
                router.push(step.route);
              }}
              className="mt-1.5 font-semibold text-[var(--color-accent)] hover:underline"
            >
              Reload {step.routeLabel}
            </button>
          </div>
        ) : null}

        <div className="mt-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={goBack}
            disabled={stepIndex === 0}
            className="btn-ghost btn-sm disabled:opacity-40"
          >
            Back
          </button>
          <div className="flex gap-2">
            <button type="button" onClick={() => close(true)} className="btn-outline btn-sm">
              Finish
            </button>
            <button type="button" onClick={goNext} className="btn-primary btn-sm">
              {stepIndex === GUIDE_STEPS.length - 1 ? 'Done' : 'Next'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
