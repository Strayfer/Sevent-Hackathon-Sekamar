"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { getA11yServerSnapshot, getA11ySnapshot, subscribeA11y } from "@/lib/a11y";
import { tr, useLang } from "@/lib/i18n";
import {
  TUTORIAL_STEPS,
  completeTutorial,
  getTutorialServerSnapshot,
  getTutorialSnapshot,
  nextTutorialStep,
  prevTutorialStep,
  skipTutorial,
  subscribeTutorial,
} from "@/lib/tutorial";

interface RectBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface TooltipPlacement {
  left: number;
  top: number;
  width: number;
  centered: boolean;
}

const PAD = 6;
const VIEWPORT_MARGIN = 12;
const GAP = 14;
const MAX_TOOLTIP_WIDTH = 384; // max-w-sm

function findVisibleTarget(targetId: string): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const nodes = document.querySelectorAll<HTMLElement>(`[data-tutorial="${targetId}"]`);
  for (const el of nodes) {
    const r = el.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) return el;
  }
  return null;
}

function clampRectToViewport(r: DOMRect): RectBox {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const left = Math.max(4, Math.min(vw - 8, r.left - PAD));
  const top = Math.max(4, Math.min(vh - 8, r.top - PAD));
  const right = Math.min(vw - 4, r.right + PAD);
  const bottom = Math.min(vh - 4, r.bottom + PAD);
  return {
    left,
    top,
    width: Math.max(24, right - left),
    height: Math.max(24, bottom - top),
  };
}

function computePlacement(targetRect: RectBox | null, tooltipHeight: number): TooltipPlacement {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(MAX_TOOLTIP_WIDTH, vw - VIEWPORT_MARGIN * 2);
  const h = Math.min(tooltipHeight || 190, vh - VIEWPORT_MARGIN * 2);

  if (!targetRect) {
    return {
      left: Math.max(VIEWPORT_MARGIN, Math.round((vw - width) / 2)),
      top: Math.max(VIEWPORT_MARGIN, Math.round((vh - h) / 2)),
      width,
      centered: true,
    };
  }

  const spaceBelow = vh - (targetRect.top + targetRect.height) - VIEWPORT_MARGIN;
  const spaceAbove = targetRect.top - VIEWPORT_MARGIN;

  let top: number;
  if (spaceBelow >= h + GAP) {
    top = targetRect.top + targetRect.height + GAP;
  } else if (spaceAbove >= h + GAP) {
    top = targetRect.top - h - GAP;
  } else {
    top = Math.max(VIEWPORT_MARGIN, Math.min(vh - h - VIEWPORT_MARGIN, vh - h - VIEWPORT_MARGIN));
  }

  // Align left edge near target center while keeping strictly within viewport margins
  const targetCenterX = targetRect.left + targetRect.width / 2;
  const rawLeft = targetCenterX - width / 2;
  const left = Math.max(VIEWPORT_MARGIN, Math.min(vw - width - VIEWPORT_MARGIN, Math.round(rawLeft)));

  return {
    left,
    top: Math.max(VIEWPORT_MARGIN, Math.min(vh - h - VIEWPORT_MARGIN, Math.round(top))),
    width,
    centered: false,
  };
}

/**
 * Global zero-dependency coach-mark overlay with spotlight cutout, auto-flipping tooltip,
 * keyboard focus trap, Esc skip, and reduceMotion support.
 */
export default function TutorialOverlay() {
  const lang = useLang();
  const tutorial = useSyncExternalStore(subscribeTutorial, getTutorialSnapshot, getTutorialServerSnapshot);
  const a11y = useSyncExternalStore(subscribeA11y, getA11ySnapshot, getA11yServerSnapshot);

  const [targetRect, setTargetRect] = useState<RectBox | null>(null);
  const [placement, setPlacement] = useState<TooltipPlacement>({
    left: 12,
    top: 80,
    width: 360,
    centered: true,
  });

  const dialogRef = useRef<HTMLDivElement>(null);
  const primaryBtnRef = useRef<HTMLButtonElement>(null);

  const step = tutorial.active ? TUTORIAL_STEPS[tutorial.stepIndex] ?? null : null;
  const total = TUTORIAL_STEPS.length;
  const isFirst = tutorial.stepIndex === 0;
  const isLast = tutorial.stepIndex >= total - 1;

  const measure = useCallback(
    (shouldScroll: boolean) => {
      if (!step) return;
      if (!step.target) {
        setTargetRect(null);
        const h = dialogRef.current?.getBoundingClientRect().height || 180;
        setPlacement(computePlacement(null, h));
        return;
      }

      const el = findVisibleTarget(step.target);
      if (!el) {
        setTargetRect(null);
        const h = dialogRef.current?.getBoundingClientRect().height || 180;
        setPlacement(computePlacement(null, h));
        return;
      }

      if (shouldScroll) {
        const rawRect = el.getBoundingClientRect();
        const inView = rawRect.top >= 64 && rawRect.bottom <= window.innerHeight - 64;
        if (!inView) {
          el.scrollIntoView({
            behavior: a11y.reduceMotion ? "auto" : "smooth",
            block: "center",
            inline: "nearest",
          });
        }
      }

      const rect = clampRectToViewport(el.getBoundingClientRect());
      setTargetRect(rect);
      const h = dialogRef.current?.getBoundingClientRect().height || 190;
      setPlacement(computePlacement(rect, h));
    },
    [step, a11y.reduceMotion],
  );

  // Recompute spotlight & placement whenever step changes (with short settle timers for tab/view/drawer switches)
  useEffect(() => {
    if (!tutorial.active || !step) return;

    const raf1 = window.requestAnimationFrame(() => measure(true));
    const t1 = window.setTimeout(() => measure(true), 90);
    const t2 = window.setTimeout(() => measure(false), 280);
    const tFocus = window.setTimeout(() => primaryBtnRef.current?.focus({ preventScroll: true }), 120);

    const onResizeOrScroll = () => measure(false);
    window.addEventListener("resize", onResizeOrScroll);
    window.addEventListener("scroll", onResizeOrScroll, true);

    return () => {
      window.cancelAnimationFrame(raf1);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.clearTimeout(tFocus);
      window.removeEventListener("resize", onResizeOrScroll);
      window.removeEventListener("scroll", onResizeOrScroll, true);
    };
  }, [tutorial.active, tutorial.stepIndex, step, measure]);

  // Esc skips at every step; Tab / Shift+Tab focus trap stays inside tooltip dialog
  useEffect(() => {
    if (!tutorial.active) return;

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        skipTutorial();
        return;
      }
      if (e.key === "Tab" && dialogRef.current) {
        const focusables = Array.from(
          dialogRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        );
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const activeEl = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (!activeEl || activeEl === first || !dialogRef.current.contains(activeEl)) {
            e.preventDefault();
            last.focus();
          }
        } else {
          if (!activeEl || activeEl === last || !dialogRef.current.contains(activeEl)) {
            e.preventDefault();
            first.focus();
          }
        }
      }
    }

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [tutorial.active]);

  if (!tutorial.active || !step || typeof document === "undefined") return null;

  const transitionCls = a11y.reduceMotion ? "" : "transition-all duration-200 ease-out";
  const bodyText = tr(lang, step.textId, step.textEn);

  return createPortal(
    <div className="fixed inset-0 z-[70] pointer-events-none" aria-live="polite">
      {/* Click-blocking transparent layer so clicks outside don't trigger underlying UI during tour */}
      <div
        className="fixed inset-0 pointer-events-auto"
        style={{ background: targetRect ? "transparent" : "rgba(0, 0, 0, 0.6)" }}
        aria-hidden="true"
      />

      {/* Spotlight ring with 9999px dark shadow cutout around target element */}
      {targetRect && (
        <div
          aria-hidden="true"
          style={{
            left: `${targetRect.left}px`,
            top: `${targetRect.top}px`,
            width: `${targetRect.width}px`,
            height: `${targetRect.height}px`,
            boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.6)",
          }}
          className={`pointer-events-none fixed rounded-[14px] ring-2 ring-[var(--accent)] ${transitionCls}`}
        />
      )}

      {/* Accessible Coach-Mark Tooltip Dialog */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={tr(lang, `Panduan Sekamar langkah ${tutorial.stepIndex + 1} dari ${total}`, `Sekamar Tour step ${tutorial.stepIndex + 1} of ${total}`)}
        aria-describedby="tutorial-step-body"
        style={{
          left: `${placement.left}px`,
          top: `${placement.top}px`,
          width: `${placement.width}px`,
        }}
        className={`card pointer-events-auto fixed max-w-sm rounded-2xl p-4 shadow-2xl ${transitionCls}`}
      >
        {/* Top bar: step count + progress dots + close/skip icon */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <span className="rp shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">
              {tutorial.stepIndex + 1} / {total}
            </span>
            <div className="flex items-center gap-1 overflow-hidden" aria-hidden="true">
              {TUTORIAL_STEPS.map((s, idx) => (
                <span
                  key={s.id}
                  className={`h-1.5 rounded-full ${
                    idx === tutorial.stepIndex
                      ? "w-3.5 bg-accent"
                      : idx < tutorial.stepIndex
                        ? "w-1.5 bg-accent/45"
                        : "w-1.5 bg-line"
                  }`}
                />
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={skipTutorial}
            aria-label={tr(lang, "Lewati tutorial", "Skip tutorial")}
            title={tr(lang, "Lewati tutorial (Esc)", "Skip tutorial (Esc)")}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-subtle transition-colors hover:bg-surface2 hover:text-fg"
          >
            <X size={13} />
          </button>
        </div>

        {/* Step Description */}
        <p id="tutorial-step-body" className="mt-2.5 text-[13px] leading-relaxed text-prose">
          {bodyText}
        </p>

        {/* Actions: Lewati (always visible) + Kembali + Lanjut/Selesai */}
        <div className="mt-3.5 flex items-center justify-between gap-2 border-t border-line pt-3">
          <button
            type="button"
            onClick={skipTutorial}
            className="btn btn-ghost btn-sm h-8 rounded-lg px-2 text-xs text-muted hover:text-fg"
          >
            {tr(lang, "Lewati", "Skip")}
          </button>

          <div className="flex items-center gap-1.5">
            {!isFirst && (
              <button
                type="button"
                onClick={prevTutorialStep}
                className="btn btn-secondary btn-sm h-8 rounded-lg px-2.5 text-xs"
              >
                <ChevronLeft size={13} />
                {tr(lang, "Kembali", "Back")}
              </button>
            )}
            <button
              ref={primaryBtnRef}
              type="button"
              onClick={isLast ? completeTutorial : nextTutorialStep}
              className="btn btn-primary btn-sm h-8 rounded-lg px-3 text-xs"
            >
              {isLast ? tr(lang, "Selesai", "Done") : tr(lang, "Lanjut", "Next")}
              {!isLast && <ChevronRight size={13} />}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
