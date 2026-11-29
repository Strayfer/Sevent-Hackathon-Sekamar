"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { ChevronLeft, ChevronRight, GripHorizontal, X } from "lucide-react";
import { getA11yServerSnapshot, getA11ySnapshot, subscribeA11y } from "@/lib/a11y";
import { tr, useLang } from "@/lib/i18n";
import {
  TUTORIAL_STEPS,
  completeTutorial,
  getTutorialServerSnapshot,
  getTutorialSnapshot,
  nextTutorialStep,
  prevTutorialStep,
  skipAbsentOptionalStep,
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
}

const PAD = 6;
const VIEWPORT_MARGIN = 12;
const GAP = 14;
const MAX_TOOLTIP_WIDTH = 384; // max-w-sm

function findVisibleTarget(targetId: string | null | undefined): HTMLElement | null {
  if (!targetId || typeof document === "undefined") return null;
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

function clampTooltipPos(left: number, top: number, width: number, height: number): TooltipPlacement {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const clampedW = Math.min(width, vw - VIEWPORT_MARGIN * 2);
  const clampedH = Math.min(height || 180, vh - VIEWPORT_MARGIN * 2);
  const maxLeft = Math.max(VIEWPORT_MARGIN, vw - clampedW - VIEWPORT_MARGIN);
  const maxTop = Math.max(VIEWPORT_MARGIN, vh - clampedH - VIEWPORT_MARGIN);
  return {
    left: Math.max(VIEWPORT_MARGIN, Math.min(maxLeft, Math.round(left))),
    top: Math.max(VIEWPORT_MARGIN, Math.min(maxTop, Math.round(top))),
    width: clampedW,
  };
}

/**
 * Compute default tooltip placement near targetRect without covering the target element.
 * Tries below -> above -> right -> left -> whichever side has the most breathing room.
 */
function computePlacement(targetRect: RectBox | null, tooltipHeight: number): TooltipPlacement {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const width = Math.min(MAX_TOOLTIP_WIDTH, vw - VIEWPORT_MARGIN * 2);
  const h = Math.min(tooltipHeight || 185, vh - VIEWPORT_MARGIN * 2);

  if (!targetRect) {
    return clampTooltipPos((vw - width) / 2, (vh - h) / 2, width, h);
  }

  const targetCenterX = targetRect.left + targetRect.width / 2;
  const alignedLeft = targetCenterX - width / 2;

  const spaceBelow = vh - (targetRect.top + targetRect.height) - VIEWPORT_MARGIN;
  const spaceAbove = targetRect.top - VIEWPORT_MARGIN;
  const spaceRight = vw - (targetRect.left + targetRect.width) - VIEWPORT_MARGIN;
  const spaceLeft = targetRect.left - VIEWPORT_MARGIN;

  if (spaceBelow >= h + GAP) {
    return clampTooltipPos(alignedLeft, targetRect.top + targetRect.height + GAP, width, h);
  }
  if (spaceAbove >= h + GAP) {
    return clampTooltipPos(alignedLeft, targetRect.top - h - GAP, width, h);
  }
  if (spaceRight >= width + GAP) {
    const centeredTop = targetRect.top + targetRect.height / 2 - h / 2;
    return clampTooltipPos(targetRect.left + targetRect.width + GAP, centeredTop, width, h);
  }
  if (spaceLeft >= width + GAP) {
    const centeredTop = targetRect.top + targetRect.height / 2 - h / 2;
    return clampTooltipPos(targetRect.left - width - GAP, centeredTop, width, h);
  }

  // Fallback when target fills most of the viewport: dock to the edge with more clearance
  if (spaceAbove > spaceBelow) {
    return clampTooltipPos(alignedLeft, VIEWPORT_MARGIN, width, h);
  }
  return clampTooltipPos(alignedLeft, vh - h - VIEWPORT_MARGIN, width, h);
}

/**
 * Global zero-dependency coach-mark overlay:
 * - Strictly non-blocking (pointer-events: none on all spotlight/dim layers; user can type & click underneath)
 * - Draggable via header grip (pointer capture, viewport clamped, preserved across steps once dragged this session)
 * - No focus trap or aria-modal; announces steps via aria-live="polite"; Esc always skips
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
  });
  const [dragging, setDragging] = useState(false);

  const cardRef = useRef<HTMLDivElement>(null);
  const draggedPosRef = useRef<{ sessionId: number; left: number; top: number } | null>(null);
  const dragSessionRef = useRef<{ pointerId: number; offsetX: number; offsetY: number } | null>(null);

  const step = tutorial.active ? TUTORIAL_STEPS[tutorial.stepIndex] ?? null : null;
  const total = TUTORIAL_STEPS.length;
  const isFirst = tutorial.stepIndex === 0;
  const isLast = tutorial.stepIndex >= total - 1;

  const getUserDraggedPos = useCallback((): { left: number; top: number } | null => {
    const saved = draggedPosRef.current;
    if (!saved || saved.sessionId !== tutorial.sessionId) return null;
    return { left: saved.left, top: saved.top };
  }, [tutorial.sessionId]);

  const measure = useCallback(
    (shouldScroll: boolean): boolean => {
      if (!step) return true;
      const vw = window.innerWidth;
      const width = Math.min(MAX_TOOLTIP_WIDTH, vw - VIEWPORT_MARGIN * 2);
      const h = cardRef.current?.getBoundingClientRect().height || 185;
      const userPos = getUserDraggedPos();

      if (!step.target) {
        setTargetRect(null);
        setPlacement(
          userPos ? clampTooltipPos(userPos.left, userPos.top, width, h) : computePlacement(null, h),
        );
        return true;
      }

      const el = findVisibleTarget(step.target) ?? findVisibleTarget(step.fallbackTarget);
      if (!el) {
        setTargetRect(null);
        setPlacement(
          userPos ? clampTooltipPos(userPos.left, userPos.top, width, h) : computePlacement(null, h),
        );
        return false;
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
      setPlacement(
        userPos ? clampTooltipPos(userPos.left, userPos.top, width, h) : computePlacement(rect, h),
      );
      return true;
    },
    [step, a11y.reduceMotion, getUserDraggedPos],
  );

  // Recompute spotlight & placement whenever step changes; auto-skip optional steps whose target isn't mounted
  useEffect(() => {
    if (!tutorial.active || !step) return;

    const raf1 = window.requestAnimationFrame(() => measure(true));
    const t1 = window.setTimeout(() => measure(true), 90);
    const t2 = window.setTimeout(() => {
      const found = measure(false);
      if (!found && step.optional) {
        skipAbsentOptionalStep(step.id);
      }
    }, 240);

    const onResizeOrScroll = () => measure(false);
    window.addEventListener("resize", onResizeOrScroll);
    window.addEventListener("scroll", onResizeOrScroll, true);

    return () => {
      window.cancelAnimationFrame(raf1);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener("resize", onResizeOrScroll);
      window.removeEventListener("scroll", onResizeOrScroll, true);
    };
  }, [tutorial.active, tutorial.stepIndex, step, measure]);

  // Esc still skips at every step without trapping focus or intercepting typing
  useEffect(() => {
    if (!tutorial.active) return;

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        skipTutorial();
      }
    }

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [tutorial.active]);

  function onHeaderPointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if ((e.target as HTMLElement).closest("button")) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const rect = cardRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragSessionRef.current = {
      pointerId: e.pointerId,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
    };
    setDragging(true);
  }

  function onHeaderPointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const drag = dragSessionRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const rect = cardRef.current?.getBoundingClientRect();
    const w = rect?.width || placement.width;
    const h = rect?.height || 185;
    const next = clampTooltipPos(e.clientX - drag.offsetX, e.clientY - drag.offsetY, w, h);
    draggedPosRef.current = { sessionId: tutorial.sessionId, left: next.left, top: next.top };
    setPlacement(next);
  }

  function finishDrag(e: React.PointerEvent<HTMLDivElement>) {
    const drag = dragSessionRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const rect = cardRef.current?.getBoundingClientRect();
    const w = rect?.width || placement.width;
    const h = rect?.height || 185;
    const finalPos = clampTooltipPos(e.clientX - drag.offsetX, e.clientY - drag.offsetY, w, h);
    draggedPosRef.current = { sessionId: tutorial.sessionId, left: finalPos.left, top: finalPos.top };
    setPlacement(finalPos);
    dragSessionRef.current = null;
    setDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
  }

  if (!tutorial.active || !step || typeof document === "undefined") return null;

  const transitionCls = a11y.reduceMotion || dragging ? "" : "transition-all duration-200 ease-out";
  const bodyText = tr(lang, step.textId, step.textEn);
  const stepAnnouncement = tr(
    lang,
    `Panduan langkah ${tutorial.stepIndex + 1} dari ${total}: ${bodyText}`,
    `Tour step ${tutorial.stepIndex + 1} of ${total}: ${bodyText}`,
  );

  return createPortal(
    <div className="pointer-events-none fixed inset-0 z-[70]">
      {/* Polite screen-reader step announcement (non-modal, never steals focus) */}
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {stepAnnouncement}
      </span>

      {/* Non-blocking dim layer when step has no spotlight target (e.g. Finish step) */}
      {!targetRect && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0"
          style={{ background: "rgba(0, 0, 0, 0.52)" }}
        />
      )}

      {/* Non-blocking spotlight ring with dark outer shadow cutout */}
      {targetRect && (
        <div
          aria-hidden="true"
          style={{
            left: `${targetRect.left}px`,
            top: `${targetRect.top}px`,
            width: `${targetRect.width}px`,
            height: `${targetRect.height}px`,
            boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.55)",
          }}
          className={`pointer-events-none fixed rounded-[14px] ring-2 ring-[var(--accent)] ${
            a11y.reduceMotion ? "" : "transition-all duration-200 ease-out"
          }`}
        />
      )}

      {/* Draggable, Interactive Coach-Mark Tooltip Card (ONLY element receiving pointer events) */}
      <div
        ref={cardRef}
        role="region"
        aria-label={tr(
          lang,
          `Panduan Sekamar langkah ${tutorial.stepIndex + 1} dari ${total}`,
          `Sekamar Tour step ${tutorial.stepIndex + 1} of ${total}`,
        )}
        aria-describedby="tutorial-step-body"
        data-tutorial-tooltip="true"
        style={{
          left: `${placement.left}px`,
          top: `${placement.top}px`,
          width: `${placement.width}px`,
        }}
        className={`card pointer-events-auto fixed max-w-sm rounded-2xl p-4 shadow-2xl ${transitionCls}`}
      >
        {/* Draggable Top Header Grip Bar (buttons excluded) */}
        <div
          data-tutorial-drag-handle="true"
          onPointerDown={onHeaderPointerDown}
          onPointerMove={onHeaderPointerMove}
          onPointerUp={finishDrag}
          onPointerCancel={finishDrag}
          style={{ touchAction: "none" }}
          className={`flex select-none items-center justify-between gap-2 ${
            dragging ? "cursor-grabbing" : "cursor-grab"
          }`}
        >
          <div className="flex min-w-0 items-center gap-2">
            <GripHorizontal size={14} className="shrink-0 text-subtle" aria-hidden="true" />
            <span className="rp shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent">
              {tutorial.stepIndex + 1} / {total}
            </span>
            <div className="flex items-center gap-0.5 overflow-hidden" aria-hidden="true">
              {TUTORIAL_STEPS.map((s, idx) => (
                <span
                  key={s.id}
                  className={`h-1.5 rounded-full ${
                    idx === tutorial.stepIndex
                      ? "w-3 bg-accent"
                      : idx < tutorial.stepIndex
                        ? "w-1 bg-accent/45"
                        : "w-1 bg-line"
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
            className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-subtle transition-colors hover:bg-surface2 hover:text-fg"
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
