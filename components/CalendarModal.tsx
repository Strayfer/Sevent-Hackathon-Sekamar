"use client";

import { useState } from "react";
import { Check, ChevronLeft, ChevronRight, Image as ImageIcon, ImageUp } from "lucide-react";
import { ChoreIcon, IconBadge, Modal } from "./ui";
import { ConfirmPaidChoreModal } from "./Modals";
import { ProofLightbox, formatProofTimestamp } from "./ProofUI";
import { doneChore } from "@/lib/actions";
import { getEffectiveNow } from "@/lib/clock";
import { formatRp } from "@/lib/format";
import { categoryLabel, tr, useLang } from "@/lib/i18n";
import { memberNameColorClass } from "@/lib/memberColors";
import {
  choreModeShortLabel,
  choreStatusLabel,
  formatLongIndoDate,
  formatMonthYearIndo,
  getEffectiveAssignee,
  getLocalDateStr,
  getMonthGridDates,
  getProjectedScheduleForDate,
  hasScheduledMarkerOnDate,
  isIntervalTaskDue,
  turnLabel,
} from "@/lib/rotation";
import { updateState } from "@/lib/storage";
import type { AppState, Chore, Expense } from "@/lib/types";

const nm = (s: AppState, id: string | null | undefined, fallback = "Penghuni") =>
  s.members.find((m) => m.id === id)?.name ?? fallback;

const WEEKDAYS_ID = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];
const WEEKDAYS_EN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/**
 * Room Calendar modal with minimal dot-only month grid indicators:
 * - Blue dot: scheduled task activity (never repetitive "1 tgs" labels)
 * - Green dot: historical/completed activity
 * Clicking any date opens the full agenda for that day with task details & actions.
 */
export default function CalendarModal({
  state,
  activeMemberId,
  memberRole = "member",
  isReadOnlyDemo = false,
  now,
  onClose,
}: {
  state: AppState;
  activeMemberId: string | null;
  memberRole?: "admin" | "member";
  isReadOnlyDemo?: boolean;
  now: number;
  onClose: () => void;
}) {
  const lang = useLang();
  const weekdays = lang === "en" ? WEEKDAYS_EN : WEEKDAYS_ID;
  const todayDate = new Date(now);
  const todayStr = getLocalDateStr(todayDate);

  const [viewYear, setViewYear] = useState(todayDate.getFullYear());
  const [viewMonth, setViewMonth] = useState(todayDate.getMonth());
  const [selectedDate, setSelectedDate] = useState(todayStr);
  const [confirmingChore, setConfirmingChore] = useState<Chore | null>(null);
  const [lightbox, setLightbox] = useState<{
    src: string;
    title: string;
    amount?: number;
    uploaderName: string;
    timestamp: string;
    aiStatus?: string;
  } | null>(null);

  const gridDates = getMonthGridDates(viewYear, viewMonth);
  const isAdmin = !isReadOnlyDemo && memberRole === "admin";

  // Group non-cancelled Sejarah logs by local calendar date YYYY-MM-DD
  const logsByDate = new Map<string, Expense[]>();
  for (const e of state.expenses) {
    if (e.cancelled) continue;
    const dStr = getLocalDateStr(new Date(e.createdAt));
    const bucket = logsByDate.get(dStr);
    if (bucket) bucket.push(e);
    else logsByDate.set(dStr, [e]);
  }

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
  const agendaTaskCount = projectedItems.length + todayEvents.length;
  const hasTodayEvents = state.chores.some((c) => c.mode === "event");

  return (
    <>
      <Modal title={tr(lang, "Kalender Kamar", "Room Calendar")} onClose={onClose}>
        <div className="flex flex-col gap-4">
          {/* Month Navigation Header */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <button
                type="button"
                className="btn btn-secondary btn-icon btn-sm"
                onClick={prevMonth}
                aria-label={tr(lang, "Bulan sebelumnya", "Previous month")}
              >
                <ChevronLeft size={15} />
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-icon btn-sm"
                onClick={nextMonth}
                aria-label={tr(lang, "Bulan berikutnya", "Next month")}
              >
                <ChevronRight size={15} />
              </button>
            </div>

            <p className="text-[14px] font-semibold text-fg">{formatMonthYearIndo(viewYear, viewMonth, lang)}</p>

            <button type="button" className="btn btn-secondary btn-sm h-8 px-2.5 text-[12px]" onClick={jumpToday}>
              {tr(lang, "Hari ini", "Today")}
            </button>
          </div>

          {/* 7-Column Weekday Header + Clean Minimal Dot Date Grid */}
          <div>
            <div className="mb-1.5 grid grid-cols-7 text-center">
              {weekdays.map((day) => (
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
                const hasScheduled =
                  dStr >= todayStr &&
                  (hasScheduledMarkerOnDate(state.chores, state.members, dStr, todayStr) ||
                    (isCellToday && hasTodayEvents));

                return (
                  <button
                    key={dStr}
                    type="button"
                    onClick={() => setSelectedDate(dStr)}
                    aria-label={formatLongIndoDate(dStr, lang)}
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
                    <span className="mt-1 flex h-1.5 items-center justify-center gap-1" aria-hidden="true">
                      {hasLog && (
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${isSelected ? "bg-emerald-300" : "bg-emerald-500"}`}
                        />
                      )}
                      {hasScheduled && (
                        <span className={`h-1.5 w-1.5 rounded-full ${isSelected ? "bg-sky-300" : "bg-sky-500"}`} />
                      )}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Minimal Legend */}
            <div className="mt-2.5 flex flex-wrap items-center gap-4 text-[11px] text-subtle">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" aria-hidden="true" />
                {tr(lang, "Aktivitas selesai", "Completed activity")}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-sky-500" aria-hidden="true" />
                {tr(lang, "Jadwal tugas", "Scheduled tasks")}
              </span>
            </div>
          </div>

          {/* Selected Day Full Agenda Panel */}
          <div className="rounded-2xl border border-line bg-surface2 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2">
              <p className="text-[13px] font-semibold text-fg">{formatLongIndoDate(selectedDate, lang)}</p>
              <div className="flex items-center gap-1.5">
                {(isToday || isFuture) && agendaTaskCount > 0 && (
                  <span className="rp rounded-full bg-sky-500/15 px-2 py-0.5 text-[10.5px] font-medium text-sky-600 dark:text-sky-300">
                    {agendaTaskCount} {tr(lang, "tugas", agendaTaskCount === 1 ? "task" : "tasks")}
                  </span>
                )}
                <span className="rounded-full bg-surface px-2 py-0.5 text-[10.5px] font-medium text-muted ring-1 ring-inset ring-[var(--line)]">
                  {isToday
                    ? tr(lang, "Hari ini", "Today")
                    : isPast
                      ? tr(lang, "Sejarah", "History")
                      : tr(lang, "Proyeksi", "Projected")}
                </span>
              </div>
            </div>

            <div className="mt-2.5 flex flex-col gap-3">
              {/* Historical / Completed Records */}
              {(isPast || isToday) && (
                <div>
                  {isToday && (
                    <p className="mb-1.5 text-[11px] font-medium text-subtle">
                      {tr(lang, "Selesai Hari Ini", "Completed Today")}
                    </p>
                  )}
                  {selectedLogs.length === 0 ? (
                    <p className="py-0.5 text-[12px] text-subtle">
                      {isPast
                        ? tr(lang, "Tidak ada aktivitas tercatat pada tanggal ini.", "No completed activity recorded on this date.")
                        : tr(lang, "Belum ada aktivitas selesai hari ini.", "No activity completed yet today.")}
                    </p>
                  ) : (
                    <ul className="divide-y divide-[var(--line)]">
                      {selectedLogs.map((e) => {
                        const proofSrc = e.proofImageUrl ?? e.proofImage;
                        return (
                          <li key={e.id} className="flex items-center justify-between gap-2.5 py-2 first:pt-0 last:pb-0">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500" aria-hidden="true" />
                                <p className="truncate text-[13px] font-medium text-fg">{e.title}</p>
                              </div>
                              <p className="pl-3 text-[11.5px] text-muted">
                                <span className={memberNameColorClass(state.members, e.paidBy, "") || undefined}>
                                  {nm(state, e.paidBy, tr(lang, "Penghuni", "Roommate"))}
                                </span>{" "}
                                · {categoryLabel(e.category, lang)}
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
                                      uploaderName: nm(state, e.paidBy, tr(lang, "Penghuni", "Roommate")),
                                      timestamp: formatProofTimestamp(e.createdAt, lang),
                                      aiStatus: e.ocrSummary,
                                    })
                                  }
                                >
                                  <ImageIcon size={11} />
                                  {tr(lang, "Bukti", "Proof")}
                                </button>
                              )}
                              <span className="rp text-[12.5px] font-medium text-fg">
                                {e.amount > 0 ? formatRp(e.amount) : tr(lang, "Gratis", "Free")}
                              </span>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              )}

              {/* Scheduled / Active Tasks for Selected Date (with actions when Today) */}
              {(isToday || isFuture) && (
                <div>
                  {isToday && (
                    <p className="mb-1.5 border-t border-line pt-2.5 text-[11px] font-medium text-subtle">
                      {tr(lang, "Agenda Tugas Hari Ini", "Today's Task Agenda")}
                    </p>
                  )}
                  {agendaTaskCount === 0 ? (
                    <p className="py-1 text-[12.5px] text-subtle">
                      {tr(
                        lang,
                        "Tidak ada jadwal piket atau tugas rutin pada tanggal ini.",
                        "No scheduled chores on this date.",
                      )}
                    </p>
                  ) : (
                    <ul className="divide-y divide-[var(--line)]">
                      {projectedItems.map((it) => {
                        const isMine = !!it.assigneeId && it.assigneeId === activeMemberId;
                        const canComplete = !isReadOnlyDemo && isToday && it.kind === "interval" && (isAdmin || isMine);
                        const hasCost = (it.chore.cost ?? 0) > 0;
                        const dueNow = it.kind === "interval" && isToday && isIntervalTaskDue(it.chore, todayStr);
                        return (
                          <li
                            key={`${it.chore.id}-${it.kind}`}
                            className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-2">
                              <IconBadge size="sm" tone={isMine ? "sage" : "default"}>
                                <ChoreIcon name={it.chore.name} size={13} />
                              </IconBadge>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <p className="truncate text-[13px] font-medium text-fg">{it.chore.name}</p>
                                  {it.kind === "shift" && it.isHandoff && (
                                    <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10px] font-medium text-accent">
                                      {tr(lang, "Ganti giliran", "Turn handoff")}
                                    </span>
                                  )}
                                  {dueNow && (
                                    <span className="rounded-full bg-warn-soft px-2 py-0.5 text-[10px] font-medium text-warn">
                                      {tr(lang, "Jatuh tempo", "Due today")}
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
                                    {turnLabel(it.assigneeId, state.members, activeMemberId, lang)}
                                  </span>{" "}
                                  · {choreModeShortLabel(it.chore.mode, lang)}
                                  {isToday && ` · ${choreStatusLabel(it.chore, state.members, todayDate, lang)}`}
                                </p>
                              </div>
                            </div>

                            {canComplete && (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm h-7 rounded-full px-2.5 text-[11.5px]"
                                onClick={() =>
                                  hasCost
                                    ? setConfirmingChore(it.chore)
                                    : updateState((s) =>
                                        doneChore(
                                          s,
                                          it.chore.id,
                                          activeMemberId,
                                          undefined,
                                          undefined,
                                          getEffectiveNow(isAdmin),
                                        ),
                                      )
                                }
                              >
                                {hasCost ? <ImageUp size={11} /> : <Check size={11} />}
                                {hasCost ? tr(lang, "Unggah Bukti", "Upload Proof") : tr(lang, "Selesai", "Done")}
                              </button>
                            )}
                          </li>
                        );
                      })}

                      {/* Today ONLY: on-demand Giliran Beli standing turns */}
                      {todayEvents.map((c) => {
                        const effId = getEffectiveAssignee(c, state.members, todayDate);
                        const isMine = !!effId && effId === activeMemberId;
                        const canComplete = !isReadOnlyDemo && (isAdmin || isMine);
                        const hasCost = (c.cost ?? 0) > 0;
                        return (
                          <li
                            key={c.id}
                            className="flex flex-wrap items-center justify-between gap-2 py-2 first:pt-0 last:pb-0"
                          >
                            <div className="flex min-w-0 flex-1 items-center gap-2">
                              <IconBadge size="sm" tone={isMine ? "sage" : "default"}>
                                <ChoreIcon name={c.name} size={13} />
                              </IconBadge>
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <p className="truncate text-[13px] font-medium text-fg">{c.name}</p>
                                  {hasCost && (
                                    <span className="rp text-[11.5px] font-medium text-accent">
                                      {formatRp(c.cost)}
                                    </span>
                                  )}
                                </div>
                                <p className="text-[11.5px] text-muted">
                                  <span
                                    className={
                                      memberNameColorClass(state.members, effId, "")
                                        ? `font-medium ${memberNameColorClass(state.members, effId)}`
                                        : undefined
                                    }
                                  >
                                    {turnLabel(effId, state.members, activeMemberId, lang)}
                                  </span>{" "}
                                  · {tr(lang, "Giliran Beli", "Purchase Turn")}
                                </p>
                              </div>
                            </div>
                            {canComplete && (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm h-7 rounded-full px-2.5 text-[11.5px]"
                                onClick={() =>
                                  hasCost
                                    ? setConfirmingChore(c)
                                    : updateState((s) =>
                                        doneChore(s, c.id, activeMemberId, undefined, undefined, getEffectiveNow(isAdmin)),
                                      )
                                }
                              >
                                {hasCost ? <ImageUp size={11} /> : <Check size={11} />}
                                {hasCost ? tr(lang, "Unggah Bukti", "Upload Proof") : tr(lang, "Selesai", "Done")}
                              </button>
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

      {confirmingChore && (
        <ConfirmPaidChoreModal
          state={state}
          chore={confirmingChore}
          activeMemberId={activeMemberId}
          memberRole={memberRole}
          onClose={() => setConfirmingChore(null)}
        />
      )}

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
