"use client";

import { useState, useSyncExternalStore } from "react";
import {
  AlertTriangle,
  CalendarDays,
  Check,
  Copy,
  FastForward,
  Image as ImageIcon,
  ImageUp,
  Leaf,
  ListChecks,
  MessageCircle,
  PieChart,
  Plus,
  QrCode,
  SlidersHorizontal,
  Undo2,
  X,
} from "lucide-react";
import { ChoreIcon, IconBadge } from "./ui";
import { ConfirmPaidChoreModal, ManualModal, PatunganPayModal } from "./Modals";
import { ProofLightbox, formatProofTimestamp } from "./ProofUI";
import { getA11yServerSnapshot, getA11ySnapshot, subscribeA11y } from "@/lib/a11y";
import { CATEGORIES, budgetSnapshot, categoryTotals, currentMonthExpenses } from "@/lib/budget";
import { buildResponsibilityReport, buildResponsibilityWaText } from "@/lib/analytics";
import { getEffectiveNow, getOffsetDays, setOffsetDays } from "@/lib/clock";
import { categoryLabel, tr, useLang } from "@/lib/i18n";
import {
  choreCostLabel,
  choreModeLabel,
  choreStatusLabel,
  formatLongIndoDate,
  formatSejarahDate,
  getEffectiveAssignee,
  getLocalDateStr,
  getShiftInfo,
  getSuccessionQueue,
  isIntervalTaskDue,
  turnLabel,
} from "@/lib/rotation";
import { formatRp, shortHash } from "@/lib/format";
import { cancelEntry, doneChore, isWasteChoreName, pushMsg, setPatunganSharePaid } from "@/lib/actions";
import { memberChartHex, memberNameColorClass } from "@/lib/memberColors";
import { activePatunganBills } from "@/lib/patungan";
import { buildWhatsAppDeepLink, formatDailyBriefingWhatsApp } from "@/lib/share";
import { updateState } from "@/lib/storage";
import type { AppState, Category, ChatCard, Chore, Expense, PatunganShare } from "@/lib/types";

const nm = (s: AppState, id: string | null | undefined, fallback = "Penghuni") =>
  s.members.find((m) => m.id === id)?.name ?? fallback;

const CATEGORY_HEX: Record<Category, string> = {
  Air: "#0ea5e9",
  Listrik: "#f59e0b",
  Pangan: "#f97316",
  Kebersihan: "#10b981",
  Lainnya: "#8b5cf6",
};

interface DonutSlice {
  id: string;
  label: string;
  amount: number;
  pct: number;
  hex: string;
  textCls?: string;
}

/** Pure-SVG animated interactive Donut Chart card with Per Kategori | Per Penghuni toggle (`size="sm"` for sidebar hero). */
export function BudgetChartCard({
  state,
  now,
  embedded = false,
  size = "md",
}: {
  state: AppState;
  now: number;
  embedded?: boolean;
  size?: "sm" | "md";
}) {
  const lang = useLang();
  const a11y = useSyncExternalStore(subscribeA11y, getA11ySnapshot, getA11yServerSnapshot);
  const [mode, setMode] = useState<"kategori" | "penghuni">("kategori");
  const [activeId, setActiveId] = useState<string | null>(null);

  const monthEntries = currentMonthExpenses(state.expenses, now).filter((e) => e.amount > 0);
  const bSnap = budgetSnapshot(state.expenses, state.room.budget, now);
  const total = bSnap.total;
  const target = state.room.budget > 0 ? state.room.budget : 0;
  const clampedPct = Math.max(0, Math.min(100, bSnap.pct));

  const slices: DonutSlice[] = (() => {
    if (total <= 0) return [];
    if (mode === "kategori") {
      const catTotals = categoryTotals(state.expenses, now);
      return CATEGORIES.filter((cat) => catTotals[cat] > 0)
        .map((cat) => ({
          id: cat,
          label: categoryLabel(cat, lang),
          amount: catTotals[cat],
          pct: Math.round((catTotals[cat] / total) * 100),
          hex: CATEGORY_HEX[cat],
        }))
        .sort((a, b) => b.amount - a.amount);
    }
    const byMember = new Map<string, number>();
    for (const e of monthEntries) {
      byMember.set(e.paidBy, (byMember.get(e.paidBy) ?? 0) + e.amount);
    }
    return Array.from(byMember.entries())
      .filter(([, amt]) => amt > 0)
      .map(([memberId, amount], idx) => {
        const member = state.members.find((m) => m.id === memberId);
        return {
          id: memberId,
          label: member?.name ?? tr(lang, "Penghuni", "Roommate"),
          amount,
          pct: Math.round((amount / total) * 100),
          hex: memberChartHex(member, idx, state.members),
          textCls: memberNameColorClass(state.members, memberId, ""),
        };
      })
      .sort((a, b) => b.amount - a.amount);
  })();

  const activeSlice = slices.find((s) => s.id === activeId) ?? null;

  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  const segments = slices.reduce<Array<DonutSlice & { dashLen: number; offset: number }>>((acc, slice) => {
    const prevUsed = acc.reduce((sum, item) => sum + item.dashLen, 0);
    const dashLen = total > 0 ? (slice.amount / total) * circumference : 0;
    acc.push({ ...slice, dashLen, offset: prevUsed });
    return acc;
  }, []);

  const arcTransition = a11y.reduceMotion
    ? ""
    : "transition-[stroke-dasharray,stroke-dashoffset,stroke-width,opacity] duration-500 ease-out";

  if (size === "sm") {
    return (
      <div className="relative h-10 w-10 shrink-0" aria-hidden="true">
        <svg viewBox="0 0 160 160" className="h-full w-full -rotate-90">
          <circle
            cx="80"
            cy="80"
            r={radius}
            fill="none"
            stroke={total <= 0 ? "var(--line-strong)" : "var(--surface2)"}
            strokeWidth="26"
          />
          {segments.map((seg) => {
            const gap = segments.length > 1 ? 2.5 : 0;
            const visibleLen = Math.max(0.5, seg.dashLen - gap);
            return (
              <circle
                key={seg.id}
                cx="80"
                cy="80"
                r={radius}
                fill="none"
                stroke={seg.hex}
                strokeWidth="26"
                strokeDasharray={`${visibleLen} ${circumference}`}
                strokeDashoffset={-seg.offset}
                className={arcTransition}
              />
            );
          })}
        </svg>
      </div>
    );
  }

  const barGrad =
    bSnap.status === "lewat"
      ? "from-rose-500 to-red-600"
      : bSnap.status === "hampir"
        ? "from-amber-400 to-orange-500"
        : "from-emerald-500 to-teal-500";

  return (
    <div className={embedded ? "" : "mt-3.5 border-t border-line pt-3.5"}>
      {/* Header + Segmented Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-fg">
          <PieChart size={14} className="text-accent" />
          <span>{tr(lang, "Grafik Pengeluaran", "Spending Chart")}</span>
        </div>
        <div
          className="inline-flex rounded-lg border border-line bg-surface2 p-0.5"
          role="tablist"
          aria-label={tr(lang, "Mode tampilan grafik pengeluaran", "Spending chart mode")}
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "kategori"}
            onClick={() => {
              setMode("kategori");
              setActiveId(null);
            }}
            className={`rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
              mode === "kategori" ? "bg-surface text-fg shadow-xs" : "text-muted hover:text-fg"
            }`}
          >
            {tr(lang, "Per Kategori", "By Category")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "penghuni"}
            onClick={() => {
              setMode("penghuni");
              setActiveId(null);
            }}
            className={`rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
              mode === "penghuni" ? "bg-surface text-fg shadow-xs" : "text-muted hover:text-fg"
            }`}
          >
            {tr(lang, "Per Penghuni", "By Member")}
          </button>
        </div>
      </div>

      {/* Budget Progress Bar */}
      {target > 0 && (
        <div className="mt-3 rounded-xl border border-line bg-surface2 px-3 py-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="rp text-muted">
              <strong className="font-semibold text-fg">{formatRp(total)}</strong> / {formatRp(target)}
            </span>
            <span
              className={`rp font-semibold ${
                bSnap.status === "lewat" ? "text-bad" : bSnap.status === "hampir" ? "text-warn" : "text-ok"
              }`}
            >
              {bSnap.pct}%
            </span>
          </div>
          <div
            className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface"
            role="progressbar"
            aria-valuenow={clampedPct}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className={`h-full rounded-full bg-gradient-to-r ${barGrad}`} style={{ width: `${clampedPct}%` }} />
          </div>
        </div>
      )}

      {/* Donut Chart + Legend OR Muted Empty Ring */}
      {total <= 0 ? (
        <div className="mt-3.5 flex flex-col items-center gap-3 py-2 text-center sm:flex-row sm:text-left">
          <div className="relative h-32 w-32 shrink-0">
            <svg
              viewBox="0 0 160 160"
              className="h-full w-full -rotate-90"
              role="img"
              aria-label={tr(lang, "Diagram donat pengeluaran kosong", "Empty spending donut chart")}
            >
              <circle cx="80" cy="80" r={radius} fill="none" stroke="var(--surface2)" strokeWidth="22" />
              <circle
                cx="80"
                cy="80"
                r={radius}
                fill="none"
                stroke="var(--line)"
                strokeWidth="22"
                strokeDasharray={`${circumference * 0.25} 0`}
              />
            </svg>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-3 text-center">
              <span className="text-[10px] font-medium text-subtle">{tr(lang, "Total", "Total")}</span>
              <span className="rp text-xs font-semibold text-muted">{formatRp(0)}</span>
            </div>
          </div>
          <p className="text-xs text-muted">
            {tr(lang, "Grafik terisi setelah transaksi pertama.", "Chart populates after the first transaction.")}
          </p>
        </div>
      ) : (
        <div className="mt-3.5 flex flex-col items-center gap-4 sm:flex-row sm:items-center">
          {/* Pure-SVG Animated Interactive Donut */}
          <div className="relative h-40 w-40 shrink-0">
            <svg
              viewBox="0 0 160 160"
              className="h-full w-full -rotate-90"
              role="img"
              aria-label={tr(lang, "Diagram donat pengeluaran", "Spending donut chart")}
            >
              <circle
                cx="80"
                cy="80"
                r={radius}
                fill="none"
                stroke="var(--surface2)"
                strokeWidth="22"
              />
              {segments.map((seg) => {
                const isSelected = activeId === seg.id;
                const dimmed = activeId !== null && !isSelected;
                const gap = segments.length > 1 ? 1.5 : 0;
                const visibleLen = Math.max(0.5, seg.dashLen - gap);
                return (
                  <circle
                    key={seg.id}
                    cx="80"
                    cy="80"
                    r={radius}
                    fill="none"
                    stroke={seg.hex}
                    strokeWidth={isSelected ? 25 : 22}
                    strokeDasharray={`${visibleLen} ${circumference}`}
                    strokeDashoffset={-seg.offset}
                    opacity={dimmed ? 0.35 : 1}
                    className={`cursor-pointer ${arcTransition}`}
                    onMouseEnter={() => setActiveId(seg.id)}
                    onMouseLeave={() => setActiveId(null)}
                    onClick={() => setActiveId((cur) => (cur === seg.id ? null : seg.id))}
                  />
                );
              })}
            </svg>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
              <span className="max-w-full truncate text-[10.5px] font-medium text-subtle">
                {activeSlice ? activeSlice.label : tr(lang, "Total Bulan Ini", "This Month Total")}
              </span>
              <span className="rp mt-0.5 text-[13px] font-semibold leading-tight text-fg">
                {formatRp(activeSlice ? activeSlice.amount : total)}
              </span>
              {activeSlice && (
                <span className="rp text-[11px] font-medium text-accent">{activeSlice.pct}%</span>
              )}
            </div>
          </div>

          {/* Interactive Legend Rows */}
          <ul className="flex w-full min-w-0 flex-1 flex-col gap-1.5">
            {slices.map((s) => {
              const isSelected = activeId === s.id;
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    onMouseEnter={() => setActiveId(s.id)}
                    onMouseLeave={() => setActiveId(null)}
                    onClick={() => setActiveId((cur) => (cur === s.id ? null : s.id))}
                    className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] transition-colors ${
                      isSelected ? "bg-surface2 ring-1 ring-inset ring-[var(--line-strong)]" : "hover:bg-surface2/70"
                    }`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: s.hex }}
                        aria-hidden="true"
                      />
                      <span className={`truncate font-medium ${s.textCls || "text-fg"}`}>{s.label}</span>
                    </span>
                    <span className="rp flex shrink-0 items-center gap-2">
                      <span className="font-semibold text-fg">{formatRp(s.amount)}</span>
                      <span className="w-9 text-right text-[11.5px] text-subtle">{s.pct}%</span>
                    </span>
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

/**
 * Compact h-8 completion controls shared across ChatCards and the Live Sitrep card:
 * - shift: rotates automatically (no swap button in chat to prevent accidental turn swaps)
 * - interval / event: free tasks complete via Selesai/Done; paid tasks (cost > 0) open ConfirmPaidChoreModal via Unggah Bukti/Upload Proof
 */
export function ChoreActionButtons({
  chore,
  state,
  activeMemberId,
  memberRole,
  readOnly = false,
  nowDate,
}: {
  chore: Chore;
  state: AppState;
  activeMemberId: string | null;
  memberRole?: "admin" | "member";
  readOnly?: boolean;
  nowDate: Date;
}) {
  const lang = useLang();
  const [confirming, setConfirming] = useState(false);
  const [wasteSegregated, setWasteSegregated] = useState(false);
  const effId = getEffectiveAssignee(chore, state.members, nowDate);
  const isMine = !!effId && effId === activeMemberId;
  const todayStr = getLocalDateStr(nowDate);
  const dueInterval = chore.mode === "interval" && isIntervalTaskDue(chore, todayStr);
  const primaryBtn = isMine && (chore.mode === "event" || dueInterval);
  const hasCost = (chore.cost ?? 0) > 0;
  const showWasteToggle = !hasCost && isWasteChoreName(chore.name);

  const isAdmin =
    !readOnly && (memberRole ? memberRole === "admin" : !!activeMemberId && activeMemberId === state.adminMemberId);
  const canAct = !readOnly && !!effId && (isAdmin || isMine);

  if (!canAct || chore.mode === "shift") return null;

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
        {showWasteToggle && (
          <label
            data-tutorial="waste-segregated"
            className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] text-muted select-none"
          >
            <input
              type="checkbox"
              checked={wasteSegregated}
              onChange={(e) => setWasteSegregated(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-[var(--accent)]"
            />
            <span>{tr(lang, "Sampah terpilah (organik/anorganik)", "Waste segregated")}</span>
          </label>
        )}
        <button
          type="button"
          data-tutorial={hasCost ? "proof-upload" : undefined}
          className={`btn btn-sm h-8 text-[12.5px] ${primaryBtn ? "btn-primary" : "btn-secondary"}`}
          disabled={!effId}
          onClick={() => {
            if (hasCost) {
              setConfirming(true);
            } else {
              const seg = showWasteToggle ? wasteSegregated : undefined;
              setWasteSegregated(false);
              updateState((s) =>
                doneChore(
                  s,
                  chore.id,
                  activeMemberId,
                  undefined,
                  undefined,
                  getEffectiveNow(isAdmin),
                  undefined,
                  undefined,
                  undefined,
                  undefined,
                  lang,
                  seg,
                ),
              );
            }
          }}
          aria-label={
            hasCost
              ? tr(lang, `Unggah bukti untuk ${chore.name}`, `Upload proof for ${chore.name}`)
              : tr(lang, `Tandai ${chore.name} selesai`, `Mark ${chore.name} done`)
          }
        >
          {hasCost ? <ImageUp size={13} /> : <Check size={13} />}
          {hasCost ? tr(lang, "Unggah Bukti", "Upload Proof") : tr(lang, "Selesai", "Done")}
        </button>
      </div>
      {confirming && (
        <ConfirmPaidChoreModal
          state={state}
          chore={chore}
          activeMemberId={activeMemberId}
          memberRole={memberRole}
          onClose={() => setConfirming(false)}
        />
      )}
    </>
  );
}

/** Sleek, tight interactive rows embedded cleanly inside elevated AI response cards. */
export default function ChatCardView({
  card,
  state,
  activeMemberId,
  memberRole,
  readOnly = false,
  now,
  onOpenCalendar,
  onOpenSettings,
  onConfirmDuplicate,
}: {
  card: ChatCard;
  state: AppState;
  activeMemberId: string | null;
  memberRole?: "admin" | "member";
  readOnly?: boolean;
  now: number;
  onOpenCalendar?: () => void;
  onOpenSettings?: () => void;
  onConfirmDuplicate?: (card: Extract<ChatCard, { type: "duplicate_confirm" }>) => void;
}) {
  const lang = useLang();
  const [actedDup, setActedDup] = useState(false);
  const [copiedResp, setCopiedResp] = useState(false);
  const [paying, setPaying] = useState<{ bill: Expense; share: PatunganShare } | null>(null);
  const [manual, setManual] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [lightbox, setLightbox] = useState<{
    src: string;
    title: string;
    amount?: number;
    uploaderName?: string;
    timestamp?: string;
    aiStatus?: string;
  } | null>(null);
  const isAdmin =
    !readOnly && (memberRole ? memberRole === "admin" : !!activeMemberId && activeMemberId === state.adminMemberId);
  const nowDate = new Date(now);
  const todayStr = getLocalDateStr(nowDate);
  const appOrigin = typeof window !== "undefined" ? window.location.origin : "";

  if (card.type === "manual_cta") {
    if (readOnly) return null;
    return (
      <>
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
          <button
            type="button"
            className="btn btn-secondary btn-sm h-8 text-[12.5px]"
            disabled={state.members.length === 0}
            onClick={() => setManual(true)}
          >
            <Plus size={14} />
            {tr(lang, "Catat Aktivitas", "Log Activity")}
          </button>
        </div>
        {manual && (
          <ManualModal
            state={state}
            activeMemberId={activeMemberId}
            memberRole={memberRole}
            onClose={() => setManual(false)}
          />
        )}
      </>
    );
  }

  if (card.type === "calendar_cta") {
    return (
      <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
        <button
          type="button"
          className="btn btn-primary btn-sm h-8 text-[12.5px]"
          onClick={() => onOpenCalendar?.()}
        >
          <CalendarDays size={14} />
          {tr(lang, "Buka Kalender", "Open Calendar")}
        </button>
      </div>
    );
  }

  if (card.type === "entry") {
    const e = state.expenses.find((x) => x.id === card.expenseId);
    if (!e) {
      return (
        <div className="mt-3 border-t border-line pt-2.5 text-[12px] text-subtle">
          {tr(lang, "Catatan dibatalkan dan dihapus dari Sejarah.", "Entry cancelled and removed from History.")}
        </div>
      );
    }
    const proofSrc = e.proofImageUrl ?? e.proofImage;
    const roommateFallback = tr(lang, "Penghuni", "Roommate");
    return (
      <>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 text-[13px]">
          <div className={`min-w-0 flex-1 ${e.cancelled ? "text-subtle line-through" : ""}`}>
            <span className="font-medium text-fg">{e.title}</span>
            <span className="text-subtle"> · </span>
            <span className="rp font-medium text-fg">
              {e.amount > 0 ? formatRp(e.amount) : tr(lang, "Gratis", "Free")}
            </span>
            <span className="text-[12.5px] text-subtle">
              {" "}
              ({categoryLabel(e.category, lang)} ·{" "}
              <span
                className={
                  memberNameColorClass(state.members, e.paidBy, "")
                    ? `font-medium ${memberNameColorClass(state.members, e.paidBy)}`
                    : undefined
                }
              >
                {nm(state, e.paidBy, roommateFallback)}
              </span>
              )
            </span>
            {proofSrc ? (
              <button
                type="button"
                className="ml-2 inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent hover:underline"
                onClick={() =>
                  setLightbox({
                    src: proofSrc,
                    title: e.title,
                    amount: e.amount,
                    uploaderName: nm(state, e.paidBy, roommateFallback),
                    timestamp: formatProofTimestamp(e.createdAt, lang),
                    aiStatus: e.ocrSummary,
                  })
                }
              >
                <ImageIcon size={11} />
                {tr(lang, "Lihat Bukti", "View Proof")}
              </button>
            ) : e.amount > 0 ? (
              <span className="ml-2 rounded-full bg-surface2 px-2 py-0.5 text-[10.5px] text-subtle">
                {tr(lang, "Tanpa bukti", "No proof")}
              </span>
            ) : (
              e.receipt && (
                <span className="text-[12px] text-subtle">
                  {" "}
                  · {tr(lang, "bukti", "proof")} <span className="rp">{shortHash(e.receipt.hash)}</span>
                </span>
              )
            )}
          </div>
          {e.cancelled ? (
            <span className="text-[12px] text-subtle">{tr(lang, "Dibatalkan", "Cancelled")}</span>
          ) : !readOnly && (isAdmin || e.paidBy === activeMemberId) ? (
            <button
              type="button"
              className="btn btn-secondary btn-sm h-8 text-[12.5px]"
              onClick={() => {
                if (readOnly || (!isAdmin && e.paidBy !== activeMemberId)) return;
                updateState((s) => cancelEntry(s, e.id, activeMemberId, lang));
              }}
            >
              <Undo2 size={13} />
              {tr(lang, "Batalkan", "Undo")}
            </button>
          ) : null}
        </div>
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

  if (card.type === "budget_chart") {
    return <BudgetChartCard state={state} now={now} />;
  }

  if (card.type === "budget") {
    if (card.target <= 0) {
      return (
        <div className="mt-3 flex items-center justify-between gap-2 border-t border-line pt-3 text-[12.5px]">
          <span className="rp text-muted">
            <strong className="font-medium text-fg">{formatRp(card.total)}</strong> / {tr(lang, "Tanpa batas", "No cap")}
          </span>
          <span className="rounded-full bg-surface2 px-2 py-0.5 text-[11px] font-medium text-muted">
            {tr(lang, "Tanpa batas", "No cap")}
          </span>
        </div>
      );
    }
    const clampedPct = Math.max(0, Math.min(100, card.pct));
    const grad =
      card.status === "lewat"
        ? "from-rose-500 to-red-600"
        : card.status === "hampir"
          ? "from-amber-400 to-orange-500"
          : "from-emerald-500 to-teal-500";
    return (
      <div className="mt-3 border-t border-line pt-3">
        <div className="flex items-center justify-between gap-2 text-[12.5px]">
          <span className="rp text-muted">
            <strong className="font-medium text-fg">{formatRp(card.total)}</strong> / {formatRp(card.target)}
          </span>
          <span className="rp font-semibold text-fg">{card.pct}%</span>
        </div>
        <div
          className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-surface2"
          role="progressbar"
          aria-valuenow={clampedPct}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className={`h-full rounded-full bg-gradient-to-r ${grad}`}
            style={{ width: `${clampedPct}%` }}
          />
        </div>
      </div>
    );
  }

  if (card.type === "chores") {
    const dailySummaryText = formatDailyBriefingWhatsApp(state, now, appOrigin);
    const dailySummaryWaHref = buildWhatsAppDeepLink(dailySummaryText);

    async function copyDailySummary() {
      try {
        await navigator.clipboard.writeText(dailySummaryText);
        setCopiedSummary(true);
        window.setTimeout(() => setCopiedSummary(false), 2000);
      } catch {
        // clipboard unavailable
      }
    }

    return (
      <div className="mt-3 rounded-xl border border-line bg-surface2/45 p-3 sm:mt-3.5 sm:p-3.5">
        {/* Card Header: Giliran Hari Ini + Formatted Date */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-2.5">
          <div className="flex items-center gap-2">
            <IconBadge size="sm" tone="sage">
              <ListChecks size={14} />
            </IconBadge>
            <div className="min-w-0">
              <h4 className="text-[13.5px] font-semibold leading-tight text-fg">
                {tr(lang, "Giliran Hari Ini", "Today's Turns")}
              </h4>
              <p className="text-[11.5px] text-muted">{formatLongIndoDate(todayStr, lang)}</p>
            </div>
          </div>
          {state.chores.length > 0 && (
            <span className="rp rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] font-medium text-muted">
              {state.chores.length} {tr(lang, "tugas", state.chores.length === 1 ? "task" : "tasks")}
            </span>
          )}
        </div>

        {/* Body: Empty State CTA OR Task Rows */}
        {state.chores.length === 0 ? (
          <div className="py-5 text-center">
            <p className="text-[13px] font-medium text-fg">
              {tr(lang, "Belum ada tugas yang diatur", "No tasks configured yet")}
            </p>
            <p className="mt-1 text-[12px] text-muted">
              {tr(
                lang,
                "Tambahkan piket bergilir, tugas rutin, atau giliran beli agar jadwal kamar berjalan otomatis.",
                "Add rotating shifts, routine chores, or purchase turns to automate your room schedule.",
              )}
            </p>
            {onOpenSettings && (
              <button
                type="button"
                onClick={onOpenSettings}
                className="btn btn-primary btn-sm mt-3 h-8 rounded-full px-3.5 text-xs"
              >
                <SlidersHorizontal size={13} />
                {tr(lang, "Buka Pengaturan Kamar", "Open Room Settings")}
              </button>
            )}
          </div>
        ) : (
          <>
            <ul className="divide-y divide-[var(--line)]">
              {state.chores.map((c) => {
                const effId = getEffectiveAssignee(c, state.members, nowDate);
                const isMine = !!effId && effId === activeMemberId;
                const hasCost = (c.cost ?? 0) > 0;
                const intervalDue = c.mode === "interval" && isIntervalTaskDue(c, todayStr);
                const shiftInfo = c.mode === "shift" ? getShiftInfo(c, state.members, nowDate) : null;
                const shiftLastDay = shiftInfo?.daysRemaining === 1;
                const queue = getSuccessionQueue(c, state.members, nowDate);
                const chainNames = queue.upcomingIds.map((id) => nm(state, id));
                const statusBadgeCls = intervalDue
                  ? "bg-warn-soft text-warn"
                  : shiftLastDay
                    ? "bg-accent-soft text-accent"
                    : "bg-surface text-muted ring-1 ring-inset ring-[var(--line)]";

                return (
                  <li
                    key={c.id}
                    className="flex flex-col gap-2 py-2.5 first:pt-2.5 last:pb-1 sm:flex-row sm:items-center sm:justify-between sm:gap-2.5"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-2.5">
                      <IconBadge size="sm" tone={isMine ? "sage" : "default"}>
                        <ChoreIcon name={c.name} size={14} />
                      </IconBadge>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="text-[13px] font-medium leading-snug text-fg sm:text-[13.5px]">{c.name}</p>
                          {hasCost && (
                            <span className="rp rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent">
                              {choreCostLabel(c, lang)}
                            </span>
                          )}
                          <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${statusBadgeCls}`}>
                            {choreStatusLabel(c, state.members, nowDate, lang)}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[12px] leading-snug text-muted">
                          <span
                            className={
                              memberNameColorClass(state.members, effId, "")
                                ? `font-medium ${memberNameColorClass(state.members, effId)}`
                                : isMine
                                  ? "font-medium text-fg"
                                  : ""
                            }
                          >
                            {turnLabel(effId, state.members, activeMemberId, lang)}
                          </span>
                          <span className="text-subtle"> · {choreModeLabel(c, lang)}</span>
                        </p>
                        {chainNames.length > 0 && (
                          <p className="mt-0.5 text-[11px] leading-snug text-subtle">
                            {tr(lang, "Urutan lanjut:", "Up next:")}{" "}
                            {queue.upcomingIds.map((id, j) => {
                              const cls = memberNameColorClass(state.members, id, "");
                              return (
                                <span key={id}>
                                  {j > 0 ? " → " : ""}
                                  <span className={cls ? `font-medium ${cls}` : undefined}>{nm(state, id)}</span>
                                </span>
                              );
                            })}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pl-[42px] sm:shrink-0 sm:pl-0">
                      <ChoreActionButtons
                        chore={c}
                        state={state}
                        activeMemberId={activeMemberId}
                        memberRole={memberRole}
                        readOnly={readOnly}
                        nowDate={nowDate}
                      />
                      {c.mode === "shift" && isAdmin && !readOnly && shiftInfo && (
                        <button
                          type="button"
                          onClick={() => setOffsetDays(getOffsetDays() + shiftInfo.daysRemaining)}
                          title={tr(
                            lang,
                            `Maju +${shiftInfo.daysRemaining} hari ke pergantian berikutnya`,
                            `Jump +${shiftInfo.daysRemaining} days to next handoff`,
                          )}
                          className="btn btn-secondary btn-sm h-7 rounded-full px-2.5 text-[11px]"
                        >
                          <FastForward size={11} />
                          <span>{tr(lang, "Lompat ke giliran berikutnya", "Jump to next turn")}</span>
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>

            {/* Footer: Send Summary to WA + Copy Text */}
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5">
              <a
                href={dailySummaryWaHref}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-7 items-center gap-1.5 rounded-full border border-emerald-600/30 bg-emerald-50 px-2.5 text-[11.5px] font-medium text-emerald-700 transition-colors hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-400 dark:hover:bg-emerald-500/20"
              >
                <MessageCircle size={12} />
                {tr(lang, "Kirim Ringkasan ke WA", "Send Summary to WA")}
              </a>
              <button
                type="button"
                className="btn btn-secondary btn-sm h-7 rounded-full px-2.5 text-[11.5px]"
                onClick={() => void copyDailySummary()}
              >
                {copiedSummary ? <Check size={12} className="text-ok" /> : <Copy size={12} />}
                <span className={copiedSummary ? "text-ok" : ""}>
                  {copiedSummary ? tr(lang, "Tersalin", "Copied") : tr(lang, "Salin Teks", "Copy Text")}
                </span>
              </button>
            </div>
          </>
        )}
      </div>
    );
  }

  if (card.type === "sejarah") {
    const entries = currentMonthExpenses(state.expenses, now).slice().reverse().slice(0, 6);
    if (entries.length === 0) return null;
    return (
      <>
        <ul className="mt-3 divide-y divide-[var(--line)] border-t border-line pt-1">
          {entries.map((e) => {
            const proofSrc = e.proofImageUrl ?? e.proofImage;
            return (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2 last:pb-0 text-[13px]">
                <div className="min-w-0 flex-1">
                  <span className="font-medium text-fg">{e.title}</span>
                  <span className="text-subtle"> · </span>
                  <span
                    className={
                      memberNameColorClass(state.members, e.paidBy, "")
                        ? `font-medium ${memberNameColorClass(state.members, e.paidBy)}`
                        : "text-muted"
                    }
                  >
                    {nm(state, e.paidBy, tr(lang, "Penghuni", "Roommate"))}
                  </span>
                  <span className="text-[12px] text-subtle"> · {formatSejarahDate(e.createdAt, nowDate, lang)}</span>
                  {proofSrc && (
                    <button
                      type="button"
                      className="ml-1.5 inline-flex items-center gap-1 rounded-full bg-accent-soft px-1.5 py-0.5 text-[10.5px] font-medium text-accent"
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
                      <ImageIcon size={10} />
                      {tr(lang, "Lihat Bukti", "View Proof")}
                    </button>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="rp font-medium text-fg">
                    {e.amount > 0 ? formatRp(e.amount) : tr(lang, "Gratis", "Free")}
                  </span>
                  {!readOnly && (isAdmin || e.paidBy === activeMemberId) && (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm h-7 px-1.5 text-[12px] text-subtle hover:text-bad"
                      onClick={() => {
                        if (readOnly || (!isAdmin && e.paidBy !== activeMemberId)) return;
                        updateState((s) => cancelEntry(s, e.id, activeMemberId, lang));
                      }}
                      aria-label={tr(lang, `Batalkan ${e.title}`, `Undo ${e.title}`)}
                    >
                      <Undo2 size={12} />
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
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

  if (card.type === "patungan") {
    const all = activePatunganBills(state.expenses);
    const bills = card.billId ? all.filter((b) => b.id === card.billId) : all;
    if (bills.length === 0) return null;
    return (
      <>
        <div className="mt-3 flex flex-col gap-3 border-t border-line pt-3">
          {bills.map((bill) => {
            const payer = state.members.find((m) => m.id === bill.paidBy);
            return (
              <div key={bill.id} className="rounded-xl border border-line bg-surface2 px-3 py-2.5">
                <div className="flex items-center justify-between gap-2 border-b border-line pb-2 text-[13px]">
                  <span className="font-medium text-fg">
                    {bill.title}{" "}
                    <span className="text-[12px] font-normal text-subtle">
                      ({tr(lang, `dibayar ${payer?.name ?? "-"}`, `paid by ${payer?.name ?? "-"}`)})
                    </span>
                  </span>
                  <span className="rp font-semibold text-fg">{formatRp(bill.amount)}</span>
                </div>
                <ul className="divide-y divide-[var(--line)]">
                  {(bill.shares ?? []).map((sh) => (
                    <li
                      key={sh.memberId}
                      className="flex flex-wrap items-center justify-between gap-2 py-2 last:pb-0 text-[13px]"
                    >
                      <span>
                        <span className={`font-medium ${memberNameColorClass(state.members, sh.memberId, "text-fg")}`}>
                          {sh.memberId === activeMemberId
                            ? `${nm(state, sh.memberId, tr(lang, "Penghuni", "Roommate"))} (${tr(lang, "kamu", "you")})`
                            : nm(state, sh.memberId, tr(lang, "Penghuni", "Roommate"))}
                        </span>
                        <span className="rp ml-2 text-[12px] text-muted">{formatRp(sh.amount)}</span>
                      </span>
                      <div className="flex items-center gap-1.5">
                        {sh.paid ? (
                          <span className="rounded-full bg-ok-soft px-2 py-0.5 text-[11px] font-medium text-ok">
                            {tr(lang, "Lunas", "Paid")}
                          </span>
                        ) : !readOnly ? (
                          <>
                            {payer?.qris && (
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm h-8 text-[12.5px]"
                                onClick={() => setPaying({ bill, share: sh })}
                              >
                                <QrCode size={12} />
                                QRIS
                              </button>
                            )}
                            <button
                              type="button"
                              className="btn btn-primary btn-sm h-8 text-[12.5px]"
                              onClick={() =>
                                state.room.requireProof
                                  ? setPaying({ bill, share: sh })
                                  : updateState((s) => setPatunganSharePaid(s, bill.id, sh.memberId, true, undefined, lang))
                              }
                            >
                              {tr(lang, "Tandai Lunas", "Mark Paid")}
                            </button>
                          </>
                        ) : (
                          <span className="rounded-full bg-warn-soft px-2 py-0.5 text-[11px] font-medium text-warn">
                            {tr(lang, "Belum bayar", "Unpaid")}
                          </span>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
        {paying && (
          <PatunganPayModal
            state={state}
            bill={paying.bill}
            share={paying.share}
            onClose={() => setPaying(null)}
          />
        )}
      </>
    );
  }

  if (card.type === "responsibility") {
    const report = buildResponsibilityReport(state, now, lang);
    const waText = buildResponsibilityWaText(report, lang);
    const waHref = buildWhatsAppDeepLink(waText);
    const projPct =
      report.budgetTarget > 0 ? Math.round((report.projection.projectedSpend / report.budgetTarget) * 100) : null;
    const projCls =
      projPct === null
        ? "text-fg"
        : projPct > 100
          ? "text-bad"
          : projPct >= 80
            ? "text-warn"
            : "text-ok";

    return (
      <div className="mt-3 space-y-2.5 border-t border-line pt-3 text-[13px]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 font-semibold text-fg">
            <Leaf size={14} className="text-ok" />
            <span>{tr(lang, "Laporan Konsumsi Bertanggung Jawab", "Responsible Consumption Report")}</span>
          </div>
          <span className="rounded-full bg-surface2 px-2 py-0.5 text-[11px] font-medium text-muted">
            {report.monthLabel}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2 rounded-xl border border-line bg-surface2/50 p-2.5 text-[12px]">
          <div>
            <p className="text-subtle">{tr(lang, "Total Belanja", "Total Spend")}</p>
            <p className="rp font-semibold text-fg">
              {formatRp(report.totalSpend)}{" "}
              <span className="font-normal text-muted">({report.purchaseCount}×)</span>
            </p>
          </div>
          <div>
            <p className="text-subtle">{tr(lang, "Proyeksi Akhir Bulan", "EOM Projection")}</p>
            <p className={`rp font-semibold ${projCls}`}>
              {formatRp(report.projection.projectedSpend)}
              {projPct !== null ? ` (${projPct}%)` : ""}
            </p>
          </div>
          {report.topCategory && (
            <div>
              <p className="text-subtle">{tr(lang, "Kategori Terbesar", "Top Category")}</p>
              <p className="font-medium text-fg">
                {lang === "en" ? report.topCategory.label : report.topCategory.idLabel} · {report.topCategory.spendPct}%
              </p>
            </div>
          )}
          <div>
            <p className="text-subtle">{tr(lang, "Sampah Terpilah", "Waste Segregated")}</p>
            <p className="font-medium text-fg">
              {report.segregatedCount}/{report.wasteTotalCount} ({report.segregationPct}%)
            </p>
          </div>
        </div>

        {report.resourceEvents.length > 0 && (
          <div>
            <p className="mb-1 text-[11.5px] font-medium text-muted">
              {tr(lang, "Kejadian Konsumsi (pembelian/isi ulang)", "Resource Events (purchase/refill count)")}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {report.resourceEvents.slice(0, 5).map((ev) => (
                <span
                  key={ev.id}
                  className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2 py-0.5 text-[11.5px] text-fg"
                >
                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: ev.hex }} />
                  <span>{lang === "en" ? ev.label : ev.idLabel}:</span>
                  <strong className="rp">{ev.count}×</strong>
                </span>
              ))}
            </div>
          </div>
        )}

        {report.duplicateFlags.length > 0 && (
          <div className="space-y-1 rounded-xl border border-amber-500/30 bg-warn-soft px-2.5 py-2 text-[12px] text-warn">
            {report.duplicateFlags.map((dup) => (
              <p key={dup.choreId ?? dup.choreName} className="flex items-center gap-1.5">
                <AlertTriangle size={12} className="shrink-0" />
                <span>
                  {dup.choreName}: {dup.count}× {tr(lang, "dalam 7 hari", "in 7d")} ({formatRp(dup.totalSpend)})
                </span>
              </p>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <a
            href={waHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-emerald-600/30 bg-emerald-50 px-3 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-400 dark:hover:bg-emerald-500/20"
          >
            <MessageCircle size={13} />
            {tr(lang, "Kirim ke WA", "Send to WA")}
          </a>
          <button
            type="button"
            className="btn btn-secondary btn-sm h-8 rounded-full px-3 text-xs"
            onClick={() => {
              void navigator.clipboard?.writeText(waText);
              setCopiedResp(true);
              setTimeout(() => setCopiedResp(false), 1800);
            }}
          >
            {copiedResp ? <Check size={12} className="text-ok" /> : <Copy size={12} />}
            {copiedResp ? tr(lang, "Tersalin", "Copied") : tr(lang, "Salin", "Copy")}
          </button>
        </div>
      </div>
    );
  }

  if (card.type === "duplicate_confirm") {
    return (
      <div className="mt-3 rounded-xl border border-amber-500/35 bg-warn-soft/60 p-3 text-[13px]">
        <div className="flex items-start gap-2 text-warn">
          <AlertTriangle size={15} className="mt-0.5 shrink-0" />
          <p className="font-medium">
            {tr(
              lang,
              `Baru dibeli ${card.daysAgo} hari lalu oleh ${card.lastPaidByName} — yakin beli lagi?`,
              `Purchased ${card.daysAgo} ${card.daysAgo === 1 ? "day" : "days"} ago by ${card.lastPaidByName} — log anyway?`,
            )}
          </p>
        </div>
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={readOnly || actedDup}
            className="btn btn-primary btn-sm h-8 text-[12.5px]"
            onClick={() => {
              setActedDup(true);
              if (onConfirmDuplicate) {
                onConfirmDuplicate(card);
              } else {
                updateState((s) =>
                  doneChore(
                    s,
                    card.choreId,
                    activeMemberId,
                    undefined,
                    undefined,
                    nowDate,
                    card.amount,
                    undefined,
                    undefined,
                    undefined,
                    lang,
                    card.wasteSegregated,
                  ),
                );
              }
            }}
          >
            <Check size={13} />
            {tr(lang, "Tetap catat", "Log anyway")}
          </button>
          <button
            type="button"
            disabled={readOnly || actedDup}
            className="btn btn-secondary btn-sm h-8 text-[12.5px]"
            onClick={() => {
              setActedDup(true);
              updateState((s) =>
                pushMsg(
                  s,
                  "assistant",
                  tr(
                    lang,
                    `Dibatalkan — pembelian **${card.choreName}** tidak dicatat.`,
                    `Cancelled — **${card.choreName}** purchase was not logged.`,
                  ),
                ),
              );
            }}
          >
            <X size={13} />
            {tr(lang, "Batal", "Cancel")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <ul className="mt-3 divide-y divide-[var(--line)] border-t border-line pt-1">
      {card.items.map((it, i) => {
        const chore = it.choreId ? state.chores.find((x) => x.id === it.choreId) : null;
        return (
          <li key={i} className="flex flex-wrap items-center justify-between gap-2 py-2.5 last:pb-0 text-[13px]">
            <div className="min-w-0 flex-1 basis-40">
              <p className="font-medium text-fg">{it.title}</p>
              <p className="text-[12px] text-subtle">{it.detail}</p>
            </div>
            {chore && (
              <ChoreActionButtons
                chore={chore}
                state={state}
                activeMemberId={activeMemberId}
                memberRole={memberRole}
                readOnly={readOnly}
                nowDate={nowDate}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
}
