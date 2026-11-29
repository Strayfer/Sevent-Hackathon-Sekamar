"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { swapChore } from "@/lib/actions";
import { getEffectiveNow } from "@/lib/clock";
import { tr, useLang } from "@/lib/i18n";
import { getResolvedMemberColorOption } from "@/lib/memberColors";
import { getEffectiveAssignee } from "@/lib/rotation";
import { updateState } from "@/lib/storage";
import type { AppState, Chore } from "@/lib/types";

/** Reusable frosted roommate-picker dropdown for swapping a task's turn. */
export default function SwapTurnDropdown({
  chore,
  state,
  activeMemberId,
  isAdmin = false,
  nowDate,
  preferUp = false,
  variant = "secondary",
  disabled = false,
}: {
  chore: Chore;
  state: AppState;
  activeMemberId: string | null;
  isAdmin?: boolean;
  nowDate: Date;
  preferUp?: boolean;
  variant?: "ghost" | "secondary";
  disabled?: boolean;
}) {
  const lang = useLang();
  const [open, setOpen] = useState(false);
  const [openUp, setOpenUp] = useState(preferUp);
  const wrapRef = useRef<HTMLDivElement>(null);

  const effId = getEffectiveAssignee(chore, state.members, nowDate);
  const others = state.members.filter((m) => m.id !== effId);
  const isDisabled = disabled || !effId || others.length === 0;

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOpen(false);
      }
    }
    function onDown(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("mousedown", onDown);
    };
  }, [open]);

  function toggleMenu() {
    if (isDisabled) return;
    if (!open) {
      const rect = wrapRef.current?.getBoundingClientRect();
      const nearViewportBottom = rect ? window.innerHeight - rect.bottom < 200 : false;
      setOpenUp(preferUp || nearViewportBottom);
    }
    setOpen((v) => !v);
  }

  function pickMember(targetMemberId: string) {
    updateState((s) => swapChore(s, chore.id, activeMemberId, targetMemberId, getEffectiveNow(isAdmin), undefined, lang));
    setOpen(false);
  }

  const triggerCls =
    variant === "ghost"
      ? "btn btn-ghost btn-sm h-7 rounded-full px-2.5 text-xs text-muted hover:bg-surface2 hover:text-fg"
      : "btn btn-secondary btn-sm h-8 text-xs";

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        disabled={isDisabled}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={tr(lang, `Tukar jadwal ${chore.name}`, `Swap turn for ${chore.name}`)}
        onClick={toggleMenu}
        className={triggerCls}
      >
        <span>{tr(lang, "Tukar", "Swap")}</span>
        <ChevronDown size={12} className={`transition-transform ${open ? "rotate-180" : ""}`} />
      </button>

      {open && (
        <div
          role="menu"
          aria-label={tr(lang, `Tukar ${chore.name} ke penghuni lain`, `Swap ${chore.name} to another roommate`)}
          className={`card animate-rise absolute right-0 z-40 w-44 overflow-hidden p-1.5 shadow-lg ${
            openUp ? "bottom-full mb-1.5" : "top-full mt-1.5"
          }`}
        >
          <p className="px-2 pb-1 pt-0.5 text-[11px] font-medium text-subtle">{tr(lang, "Tukar ke:", "Swap to:")}</p>
          <ul className="flex max-h-48 flex-col gap-0.5 overflow-y-auto">
            {others.map((m) => {
              const colorOpt = getResolvedMemberColorOption(state.members, m.id);
              return (
                <li key={m.id}>
                  <button
                    type="button"
                    role="menuitem"
                    disabled={m.away}
                    onClick={() => {
                      if (m.away) return;
                      pickMember(m.id);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] transition-colors ${
                      m.away
                        ? "cursor-not-allowed text-subtle/60"
                        : "text-fg hover:bg-surface2"
                    }`}
                  >
                    <span className={`truncate font-medium ${!m.away && colorOpt ? colorOpt.textCls : ""}`}>
                      {m.name}
                    </span>
                    {m.away && <span className="shrink-0 text-[11px] text-subtle">({tr(lang, "Pergi", "Away")})</span>}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
