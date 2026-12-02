"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { CalendarClock, GripHorizontal, RotateCcw, X } from "lucide-react";
import { getA11yServerSnapshot, getA11ySnapshot, subscribeA11y } from "@/lib/a11y";
import { getOffsetDays, setOffsetDays } from "@/lib/clock";
import { tr, useLang } from "@/lib/i18n";
import { formatLongIndoDate } from "@/lib/rotation";

const POS_STORAGE_KEY = "sekamar:demoPopoverPos";
const MARGIN = 8;
const DEFAULT_INSET = 12;
const HEADER_CLEARANCE = 76;
const DEFAULT_WIDTH = 260;
const EST_HEIGHT = 176;

interface PopoverPos {
  x: number;
  y: number;
}

function getDefaultPos(width: number): PopoverPos {
  if (typeof window === "undefined") return { x: DEFAULT_INSET, y: HEADER_CLEARANCE + DEFAULT_INSET };
  const vw = window.innerWidth;
  return {
    x: Math.max(MARGIN, vw - width - DEFAULT_INSET),
    y: HEADER_CLEARANCE + DEFAULT_INSET,
  };
}

function clampPos(x: number, y: number, width: number, height: number): PopoverPos {
  if (typeof window === "undefined") return { x, y };
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const minX = MARGIN;
  const maxX = Math.max(MARGIN, vw - width - MARGIN);
  const minY = HEADER_CLEARANCE + MARGIN;
  const maxY = Math.max(minY, vh - height - MARGIN);
  return {
    x: Math.min(maxX, Math.max(minX, Math.round(x))),
    y: Math.min(maxY, Math.max(minY, Math.round(y))),
  };
}

function isWithinViewport(pos: PopoverPos, width: number, height: number): boolean {
  if (typeof window === "undefined") return true;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  return (
    pos.x >= MARGIN &&
    pos.x + width <= vw - MARGIN &&
    pos.y >= HEADER_CLEARANCE + MARGIN &&
    pos.y + height <= vh - MARGIN
  );
}

function readSavedPos(width: number, height: number): PopoverPos | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(POS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PopoverPos>;
    if (typeof parsed.x !== "number" || typeof parsed.y !== "number") return null;
    if (!Number.isFinite(parsed.x) || !Number.isFinite(parsed.y)) return null;
    const candidate = { x: Math.round(parsed.x), y: Math.round(parsed.y) };
    return isWithinViewport(candidate, width, height) ? candidate : null;
  } catch {
    return null;
  }
}

function savePos(pos: PopoverPos): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(POS_STORAGE_KEY, JSON.stringify(pos));
  } catch {
    // ignore storage errors
  }
}

/**
 * Non-modal Admin-only floating Demo Time-Travel popover.
 * Defaults to top-right below header pill, draggable via title bar only, clamped to viewport,
 * and persists position in localStorage ("sekamar:demoPopoverPos").
 */
export default function DemoClockPopover({
  todayStr,
  demoOffsetDays,
  onClose,
}: {
  todayStr: string;
  demoOffsetDays: number;
  onClose: () => void;
}) {
  const lang = useLang();
  const a11y = useSyncExternalStore(subscribeA11y, getA11ySnapshot, getA11yServerSnapshot);
  const cardRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ pointerId: number; offsetX: number; offsetY: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const [pos, setPos] = useState<PopoverPos>(() => {
    const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
    const w = Math.min(DEFAULT_WIDTH, vw - 24);
    return readSavedPos(w, EST_HEIGHT) ?? getDefaultPos(w);
  });

  // Fall back to default top-right anchor if saved/current position becomes off-screen after viewport resize
  useEffect(() => {
    function handleResize() {
      const rect = cardRef.current?.getBoundingClientRect();
      const w = rect?.width || Math.min(DEFAULT_WIDTH, window.innerWidth - 24);
      const h = rect?.height || EST_HEIGHT;
      setPos((cur) => (isWithinViewport(cur, w, h) ? cur : getDefaultPos(w)));
    }
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  function onTitlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    // Exclude interactive buttons (e.g. close X) from initiating drag
    if ((e.target as HTMLElement).closest("button")) return;
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const rect = cardRef.current?.getBoundingClientRect();
    if (!rect) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      pointerId: e.pointerId,
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
    };
    setDragging(true);
  }

  function onTitlePointerMove(e: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const rect = cardRef.current?.getBoundingClientRect();
    const w = rect?.width || DEFAULT_WIDTH;
    const h = rect?.height || EST_HEIGHT;
    const next = clampPos(e.clientX - drag.offsetX, e.clientY - drag.offsetY, w, h);
    setPos(next);
  }

  function finishDrag(e: React.PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const rect = cardRef.current?.getBoundingClientRect();
    const w = rect?.width || DEFAULT_WIDTH;
    const h = rect?.height || EST_HEIGHT;
    const finalPos = clampPos(e.clientX - drag.offsetX, e.clientY - drag.offsetY, w, h);
    setPos(finalPos);
    savePos(finalPos);
    dragRef.current = null;
    setDragging(false);
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
  }

  return (
    <div
      ref={cardRef}
      role="dialog"
      aria-modal="false"
      aria-label={tr(lang, "Kontrol Waktu Demo", "Demo Time Controls")}
      style={{ left: `${pos.x}px`, top: `${pos.y}px` }}
      className={`card fixed z-40 w-[260px] max-w-[calc(100vw-24px)] rounded-2xl p-3 shadow-lg ${
        a11y.reduceMotion ? "" : "animate-rise"
      }`}
    >
      {/* Draggable Title Bar ONLY */}
      <div
        onPointerDown={onTitlePointerDown}
        onPointerMove={onTitlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        style={{ touchAction: "none" }}
        className={`flex select-none items-center justify-between gap-2 border-b border-line pb-2 ${
          dragging ? "cursor-grabbing" : "cursor-grab"
        }`}
      >
        <div className="flex items-center gap-1.5 text-xs font-semibold text-fg">
          <GripHorizontal size={13} className="shrink-0 text-subtle" aria-hidden="true" />
          <CalendarClock size={14} className="shrink-0 text-amber-500" />
          <span>{tr(lang, "Waktu Demo", "Demo Time")}</span>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={tr(lang, "Tutup kontrol waktu demo", "Close demo time controls")}
          className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full text-subtle transition-colors hover:bg-surface2 hover:text-fg"
        >
          <X size={13} />
        </button>
      </div>

      <div className="mt-2.5 flex items-center justify-between gap-2">
        <span className="rp text-[12.5px] font-medium text-fg">{formatLongIndoDate(todayStr, lang)}</span>
        {demoOffsetDays !== 0 && (
          <span className="rp shrink-0 rounded-full bg-warn-soft px-2 py-0.5 text-[10.5px] font-semibold text-warn">
            {demoOffsetDays > 0 ? `+${demoOffsetDays}` : demoOffsetDays} {tr(lang, "hari", "d")}
          </span>
        )}
      </div>

      <div className="mt-2.5 grid grid-cols-4 gap-1.5">
        {([-7, -1, 1, 7] as const).map((delta) => (
          <button
            key={delta}
            type="button"
            onClick={() => setOffsetDays(getOffsetDays() + delta)}
            className="btn btn-secondary btn-sm rp h-7 rounded-lg px-0 text-[11.5px]"
            title={tr(lang, `Geser ${delta > 0 ? `+${delta}` : delta} hari`, `Shift ${delta} days`)}
          >
            {delta > 0 ? `+${delta}` : delta}
          </button>
        ))}
      </div>

      <div className="mt-2 flex items-center justify-between gap-2 pt-0.5">
        <span className="text-[11px] text-subtle">{tr(lang, "Geser hari lokal", "Local day offset")}</span>
        <button
          type="button"
          disabled={demoOffsetDays === 0}
          onClick={() => setOffsetDays(0)}
          className="btn btn-ghost btn-sm h-7 rounded-lg px-2 text-[11.5px] font-medium text-accent hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-40"
        >
          <RotateCcw size={11} />
          {tr(lang, "Hari Ini", "Today")}
        </button>
      </div>
    </div>
  );
}
