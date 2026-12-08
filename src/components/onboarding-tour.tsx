"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";

type Step = {
  id: string;
  route: string;
  target: string;
  title: string;
  content: string;
};

const STORAGE_KEY = "cfl_tour_completed_v1";
const STEPS: Step[] = [
  { id: "build-nav", route: "/dashboard", target: "tour-build-squad", title: "Let’s build your squad", content: "Start here to create your 5-coin lineup." },
  { id: "categories", route: "/build-squad", target: "tour-categories", title: "Pick one coin per category", content: "Choose one coin each from L1, L2, DeFi, Gaming and RWA." },
  { id: "budget", route: "/build-squad", target: "tour-budget", title: "Stay within 700 FP", content: "Your total squad cost must fit the fantasy budget." },
  { id: "captain", route: "/build-squad", target: "tour-captain-anchor", title: "Choose your captain", content: "Select a captain in your squad for a 2× score multiplier." },
  { id: "review", route: "/build-squad", target: "tour-review", title: "Review your squad", content: "Check your lineup and save it before entering a competition." },
  { id: "compete", route: "/competitions", target: "tour-competitions", title: "Competitions and leaderboard", content: "Enter an open competition, then track results on the leaderboard." },
];

function getTarget(id: string): HTMLElement | null {
  return document.getElementById(id);
}

export function markTourPending() {
  if (typeof window === "undefined") return;
  window.localStorage.removeItem(STORAGE_KEY);
  window.localStorage.setItem("cfl_tour_pending", "1");
}

export function markTourDone() {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORAGE_KEY, "1");
  window.localStorage.removeItem("cfl_tour_pending");
}

export function shouldAutoStartTour(): boolean {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem("cfl_tour_pending") === "1" && window.localStorage.getItem(STORAGE_KEY) !== "1";
}

export function useOnboardingTour() {
  const replay = useCallback(() => {
    if (typeof window === "undefined") return;
    window.localStorage.removeItem(STORAGE_KEY);
    window.localStorage.setItem("cfl_tour_pending", "1");
    window.dispatchEvent(new Event("cfl-tour-start"));
  }, []);
  return { replay };
}

export function OnboardingTour() {
  const router = useRouter();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<DOMRect | null>(null);
  const [missingTarget, setMissingTarget] = useState(false);
  const rafRef = useRef<number | null>(null);

  const step = STEPS[stepIndex];
  const progress = useMemo(() => `${stepIndex + 1} / ${STEPS.length}`, [stepIndex]);

  const close = useCallback((finish = false) => {
    setOpen(false);
    setMissingTarget(false);
    setTargetRect(null);
    if (finish) markTourDone();
    else window.localStorage.removeItem("cfl_tour_pending");
  }, []);

  const syncTarget = useCallback(() => {
    if (!open || !step) return;
    if (pathname !== step.route) {
      setTargetRect(null);
      setMissingTarget(false);
      return;
    }
    const el = getTarget(step.target);
    if (!el) {
      setTargetRect(null);
      setMissingTarget(true);
      return;
    }
    setMissingTarget(false);
    setTargetRect(el.getBoundingClientRect());
    el.scrollIntoView({ block: "center", inline: "nearest" });
  }, [open, pathname, step]);

  useEffect(() => {
    if (pathname === "/dashboard" && shouldAutoStartTour()) {
      window.localStorage.removeItem("cfl_tour_pending");
      setStepIndex(0);
      setOpen(true);
    }
  }, [pathname]);

  useEffect(() => {
    const onReplay = () => {
      if (shouldAutoStartTour()) {
        window.localStorage.removeItem("cfl_tour_pending");
        setStepIndex(0);
        setOpen(true);
      }
    };
    window.addEventListener("cfl-tour-start", onReplay);
    return () => window.removeEventListener("cfl-tour-start", onReplay);
  }, []);

  useEffect(() => {
    if (!open) return;
    syncTarget();
    const onResize = () => syncTarget();
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onResize, true);
    const t = window.setTimeout(syncTarget, 250);
    rafRef.current = window.requestAnimationFrame(syncTarget);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onResize, true);
      window.clearTimeout(t);
      if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
    };
  }, [open, stepIndex, pathname, syncTarget]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, close]);

  const goNext = useCallback(() => {
    if (stepIndex >= STEPS.length - 1) {
      close(true);
      return;
    }
    const next = STEPS[stepIndex + 1];
    setStepIndex(stepIndex + 1);
    if (pathname !== next.route) router.push(next.route);
  }, [close, pathname, router, stepIndex]);

  const goBack = useCallback(() => {
    if (stepIndex === 0) return;
    const prev = STEPS[stepIndex - 1];
    setStepIndex(stepIndex - 1);
    if (pathname !== prev.route) router.push(prev.route);
  }, [pathname, router, stepIndex]);

  useEffect(() => {
    if (!open || !step) return;
    if (pathname !== step.route) router.push(step.route);
  }, [open, step, pathname, router]);

  if (!open || !step) return null;

  const tooltipStyle: React.CSSProperties = targetRect
    ? {
        top: Math.min(window.innerHeight - 220, Math.max(16, targetRect.bottom + 12)),
        left: Math.min(window.innerWidth - 340, Math.max(16, targetRect.left)),
      }
    : { bottom: 24, right: 24 };

  return (
    <div aria-live="polite">
      <div className="fixed inset-0 z-[70] bg-black/35" onClick={() => close(false)} />
      {targetRect && (
        <div
          className="fixed z-[71] rounded-xl border-2 border-white/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)] pointer-events-none"
          style={{ top: targetRect.top - 6, left: targetRect.left - 6, width: targetRect.width + 12, height: targetRect.height + 12 }}
        />
      )}
      <div className="fixed z-[72] w-[min(320px,calc(100vw-2rem))] rounded-2xl border border-[var(--color-border)] bg-[var(--color-bg-primary)] p-4 shadow-2xl" style={tooltipStyle} role="dialog" aria-modal="true" aria-label="Onboarding tour">
        <div className="mb-2 flex items-center justify-between gap-3">
          <span className="text-xs font-semibold text-[var(--color-text-muted)]">GUIDE {progress}</span>
          <button onClick={() => close(false)} className="text-xs text-[var(--color-text-tertiary)] hover:text-[var(--color-text-primary)]">Skip</button>
        </div>
        <h3 className="text-base font-semibold text-[var(--color-text-primary)]">{step.title}</h3>
        <p className="mt-1 text-sm text-[var(--color-text-secondary)]">{step.content}</p>
        {missingTarget && pathname === step.route && (
          <p className="mt-2 text-xs text-[var(--color-warning)]">This step isn’t available on this screen yet. You can continue.</p>
        )}
        {pathname !== step.route && (
          <p className="mt-2 text-xs text-[var(--color-text-muted)]">Taking you to the right screen…</p>
        )}
        <div className="mt-4 flex items-center justify-between gap-2">
          <button onClick={goBack} disabled={stepIndex === 0} className="btn-ghost btn-sm disabled:opacity-40">Back</button>
          <div className="flex gap-2">
            <button onClick={() => close(true)} className="btn-outline btn-sm">Finish</button>
            <button onClick={goNext} className="btn-primary btn-sm">{stepIndex === STEPS.length - 1 ? "Done" : "Next"}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
