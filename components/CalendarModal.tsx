"use client";

import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Image as ImageIcon } from "lucide-react";
import { ChoreIcon, IconBadge, Modal } from "./ui";
import { ProofLightbox, formatProofTimestamp } from "./ProofUI";
import { formatRp } from "@/lib/format";
import { memberNameColorClass } from "@/lib/memberColors";
import {
  choreModeShortLabel,
  formatLongIndoDate,
  formatMonthYearIndo,
  getEffectiveAssignee,
  getLocalDateStr,
  getMonthGridDates,
  getProjectedScheduleForDate,
  hasScheduledMarkerOnDate,
  turnLabel,
} from "@/lib/rotation";
import type { AppState, Expense } from "@/lib/types";

const WEEKDAYS = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];

const nm = (s: AppState, id: string | null | undefined) =>
  s.members.find((m) => m.id === id)?.name ?? "Penghuni";

/** Pure React + Tailwind monthly calendar modal with past Sejarah logs & live future shift/interval projection. */
export default function CalendarModal({
  state,
  activeMemberId,
  now,
  onClose,
}: {
  state: AppState;
  activeMemberId: string | null;
  now: number;
  onClose: () => void;
}) {
  const todayDate = useMemo(() => new Date(now), [now]);
  const todayStr = useMemo(() => getLocalDateStr(todayDate), [todayDate]);

  const [viewYear, setViewYear] = useState(todayDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(todayDate.getMonth());
  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [lightbox, setLightbox] = useState<{
    src: string;
    title: string;
    amount?: number;
    uploaderName: string;
    timestamp: string;
    aiStatus?: string;
  } | null>(null);

  // Map active Sejarah entries strictly by local calendar date (never UTC .slice(0, 10))
  const logsByDate = useMemo(() => {
    const map = new Map<string, Expense[]>();
    for (const e of state.expenses) {
      if (e.cancelled) continue;
      const key = getLocalDateStr(new Date(e.createdAt));
      const arr = map.get(key);
      if (arr) arr.push(e);
      else map.set(key, [e]);
    }
    return map;
  }, [state.expenses]);

  const gridDates = useMemo(() => getMonthGridDates(viewYear, viewMonth), [viewYear, viewMonth]);

  function prevMonth() {
    if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  }

  function nextMonth() {
    if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  }

  function jumpToday() {
    setViewYear(todayDate.getFullYear());
    setViewMonth(todayDate.getMonth());
    setSelectedDate(todayStr);
  }

  const isPast = selectedDate < todayStr;
  const isToday = selectedDate === todayStr;
  const isFuture = selectedDate > todayStr;

  const selectedLogs = logsByDate.get(selectedDate) ?? [];
  const projectedItems = isPast
    ? []
    : getProjectedScheduleForDate(state.chores, state.members, selectedDate, todayStr);
  const todayEvents = isToday ? state.chores.filter((c) => c.mode === "event") : [];

  return (
    <>
      <Modal title="Kalender Kamar" onClose={onClose}>
        <div className="flex flex-col gap-4">
          {/* Month Navigation Header */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                className="btn btn-secondary btn-icon btn-sm"
                onClick={prevMonth}
                aria-label="Bulan sebelumnya"
              >
                <ChevronLeft size={15} />
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-icon btn-sm"
                onClick={nextMonth}
                aria-label="Bulan berikutnya"
              >
                <ChevronRight size={15} />
              </button>
            </div>

            <p className="text-[14px] font-semibold text-fg">{formatMonthYearIndo(viewYear, viewMonth)}</p>

            <button type="button" className="btn btn-secondary btn-sm h-8 px-2.5 text-[12px]" onClick={jumpToday}>
              Hari ini
            </button>
          </div>

          {/* 7-Column Weekday Header + Date Grid */}
          <div>
            <div className="mb-1.5 grid grid-cols-7 text-center">
              {WEEKDAYS.map((day) => (
                <span key={day} className="text-[11px] font-medium text-subtle">
                  {day}
                </span>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-1">
              {gridDates.map((dStr) => {
                const dayNum = Number(dStr.slice(8, 10));
                const monthNum = Number(dStr.slice(5, 7)) - 1;
                const inMonth = monthNum === viewMonth;
                const isCellToday = dStr === todayStr;
                const isSelected = dStr === selectedDate;
                const hasLog = (logsByDate.get(dStr)?.length ?? 0) > 0;
                const hasSchedule = hasScheduledMarkerOnDate(state.chores, state.members, dStr, todayStr);

                return (
                  <button
                    key={dStr}
                    type="button"
                    onClick={() => setSelectedDate(dStr)}
                    aria-label={formatLongIndoDate(dStr)}
                    aria-pressed={isSelected}
                    className={`flex h-10 flex-col items-center justify-center rounded-xl text-[12.5px] transition-colors ${
                      isSelected
                        ? "bg-cta font-semibold text-cta-fg"
                        : isCellToday
                          ? "bg-accent-soft font-semibold text-accent ring-1 ring-inset ring-[var(--accent)]"
                          : inMonth
                            ? "text-fg hover:bg-surface2"
                            : "text-subtle/50 hover:bg-surface2"
                    }`}
                  >
                    <span className="rp leading-none">{dayNum}</span>
                    <span className="mt-1 flex h-1.5 items-center gap-1" aria-hidden="true">
                      {hasLog && (
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${isSelected ? "bg-emerald-300" : "bg-emerald-500"}`}
                        />
                      )}
                      {hasSchedule && (
                        <span className={`h-1.5 w-1.5 rounded-full ${isSelected ? "bg-sky-300" : "bg-sky-500"}`} />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Compact Legend */}
            <div className="mt-2.5 flex flex-wrap items-center gap-4 text-[11px] text-subtle">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                Catatan Sejarah
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-sky-500" aria-hidden="true" />
                Jadwal mendatang
              </span>
            </div>
          </div>

          {/* Day Detail Panel */}
          <div className="rounded-2xl border border-line bg-surface2 p-3.5">
            <div className="flex items-center justify-between gap-2 border-b border-line pb-2">
              <p className="text-[13px] font-semibold text-fg">{formatLongIndoDate(selectedDate)}</p>
              <span className="rounded-full bg-surface px-2 py-0.5 text-[10.5px] font-medium text-muted ring-1 ring-inset ring-[var(--line)]">
                {isToday ? "Hari ini" : isPast ? "Sejarah" : "Proyeksi"}
              </span>
            </div>

            <div className="mt-2.5 flex flex-col gap-3">
              {/* Recorded Sejarah Logs (Past & Today) */}
              {(isPast || isToday) && (
                <div>
                  {isToday && <p className="mb-1.5 text-[11px] font-medium text-subtle">Catatan Hari Ini</p>}
                  {selectedLogs.length === 0 ? (
                    isPast ? (
                      <p className="py-1 text-[12.5px] text-subtle">Tidak ada catatan Sejarah pada tanggal ini.</p>
                    ) : (
                      <p className="text-[12px] text-subtle">Belum ada catatan aktivitas hari ini.</p>
                    )
                  ) : (
                    <ul className="divide-y divide-[var(--line)]">
                      {selectedLogs.map((e) => {
                        const proofSrc = e.proofImageUrl ?? e.proofImage;
                        return (
                          <li key={e.id} className="flex items-center justify-between gap-2.5 py-2 first:pt-0 last:pb-0">
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[13px] font-medium text-fg">{e.title}</p>
                              <p className="text-[11.5px] text-muted">
                                <span className={memberNameColorClass(state.members, e.paidBy, "") || undefined}>
                                  {nm(state, e.paidBy)}
                                </span>{" "}
                                · {e.category}
                                {e.amount > 0 && !proofSrc && (
                                  <span className="ml-1.5 rounded-full bg-surface px-1.5 py-0.5 text-[10px] text-subtle">
                                    Tanpa bukti
                                  </span>
                                )}
                              </p>
                            </div>
                            <div className="flex shrink-0 items-center gap-2">
                              {proofSrc && (
                                <button
                                  type="button"
                                  className="inline-flex items-center gap-1 rounded-lg border border-line bg-surface px-1.5 py-1 text-[11px] font-medium text-accent transition-colors hover:bg-accent-soft"
                                  onClick={() =>
                                    setLightbox({
                                      src: proofSrc,
                                      title: e.title,
                                      amount: e.amount,
                                      uploaderName: nm(state, e.paidBy),
                                      timestamp: formatProofTimestamp(e.createdAt),
                                      aiStatus: e.ocrSummary,
                                    })
                                  }
                                >
                                  <ImageIcon size={11} />
                                  Lihat Bukti
                                </button>
                              )}
                              <span className="rp text-[12.5px] font-medium text-fg">
                                {e.amount > 0 ? formatRp(e.amount) : "Gratis"}
                              </span>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}

              {/* Active / Projected Schedule (Today & Future) */}
              {(isToday || isFuture) && (
                <div>
                  {isToday && (
                    <p className="mb-1.5 border-t border-line pt-2.5 text-[11px] font-medium text-subtle">
                      Giliran Aktif Hari Ini
                    </p>
                  )}
                  {projectedItems.length === 0 && todayEvents.length === 0 ? (
                    <p className="py-1 text-[12.5px] text-subtle">
                      Tidak ada jadwal piket bergilir atau tugas rutin pada tanggal ini.
                    </p>
                  ) : (
                    <ul className="divide-y divide-[var(--line)]">
                      {projectedItems.map((it) => (
                        <li
                          key={`${it.chore.id}-${it.kind}`}
                          className="flex items-center justify-between gap-2.5 py-2 first:pt-0 last:pb-0"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <IconBadge size="sm" tone={it.assigneeId === activeMemberId ? "sage" : "default"}>
                              <ChoreIcon name={it.chore.name} size={13} />
                            </IconBadge>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="truncate text-[13px] font-medium text-fg">{it.chore.name}</p>
                                {it.kind === "shift" && it.isHandoff && (
                                  <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-medium text-accent">
                                    Ganti giliran
                                  </span>
                                )}
                              </div>
                              <p className="text-[11.5px] text-muted">
                                <span
                                  className={
                                    memberNameColorClass(state.members, it.assigneeId, "")
                                      ? `font-medium ${memberNameColorClass(state.members, it.assigneeId)}`
                                      : undefined
                                  }
                                >
                                  {turnLabel(it.assigneeId, state.members, activeMemberId)}
                                </span>{" "}
                                · {choreModeShortLabel(it.chore.mode)}
                              </p>
                            </div>
                          </div>
                        </li>
                      ))}

                      {/* Today ONLY: show on-demand Giliran Beli standing turns (never fabricated on future dates) */}
                      {todayEvents.map((c) => {
                        const effId = getEffectiveAssignee(c, state.members, todayDate);
                        return (
                          <li
                            key={c.id}
                            className="flex items-center justify-between gap-2.5 py-2 first:pt-0 last:pb-0"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <IconBadge size="sm" tone={effId === activeMemberId ? "sage" : "default"}>
                                <ChoreIcon name={c.name} size={13} />
                              </IconBadge>
                              <div className="min-w-0">
                                <p className="truncate text-[13px] font-medium text-fg">{c.name}</p>
                                <p className="text-[11.5px] text-muted">
                                  <span
                                    className={
                                      memberNameColorClass(state.members, effId, "")
                                        ? `font-medium ${memberNameColorClass(state.members, effId)}`
                                        : undefined
                                    }
                                  >
                                    {turnLabel(effId, state.members, activeMemberId)}
                                  </span>{" "}
                                  · Giliran Beli
                                </p>
                              </div>
                            </div>
                            {(c.cost ?? 0) > 0 && (
                              <span className="rp text-[12px] font-medium text-accent">{formatRp(c.cost)}</span>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </Modal>

      {lightbox && (
        <ProofLightbox
          src={lightbox.src}
          title={lightbox.title}
          amount={lightbox.amount}
          uploaderName={lightbox.uploaderName}
          timestamp={lightbox.timestamp}
          aiStatus={lightbox.aiStatus}
          onClose={() => setLightbox(null)}
        />
      )}
    </>
  );
}
