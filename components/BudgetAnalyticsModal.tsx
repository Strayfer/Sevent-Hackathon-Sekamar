"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import {
  AlertTriangle,
  Leaf,
  Loader2,
  MessageSquarePlus,
  ShoppingBag,
  Users,
  Wallet,
} from "lucide-react";
import { BudgetChartCard } from "./ChatCards";
import RichText from "./RichText";
import { BrandMark, Modal } from "./ui";
import {
  type AnalyticsPeriod,
  buildBudgetInsight,
  computeConsumptionAnalytics,
  computeWorkloadAnalytics,
} from "@/lib/analytics";
import { formatRp } from "@/lib/format";
import { tr, useLang } from "@/lib/i18n";
import { memberNameColorClass } from "@/lib/memberColors";
import { formatShortIndoDate } from "@/lib/rotation";
import { getSyncStatusServerSnapshot, getSyncStatusSnapshot, subscribeSyncStatus } from "@/lib/storage";
import type { AppState } from "@/lib/types";

export type AnalyticsTab = "budget" | "consumption" | "workload";

const PERIOD_OPTIONS: Array<{ id: AnalyticsPeriod; label: string }> = [
  { id: "this_month", label: "Bulan Ini" },
  { id: "last_3_months", label: "3 Bulan" },
  { id: "all_time", label: "Semua" },
];

interface SimpleDonutSlice {
  id: string;
  label: string;
  sublabel?: string;
  value: number;
  valueText: string;
  pct: number;
  hex: string;
  textCls?: string;
}

/**
 * Minimal pure-SVG Donut chart with compact legend (matches BudgetChartCard visual style).
 * Zero external chart dependencies; skips zero-value slices cleanly.
 */
function SimpleDonut({
  slices,
  totalValue,
  centerLabel,
  centerValue,
  ariaLabel,
}: {
  slices: SimpleDonutSlice[];
  totalValue: number;
  centerLabel: string;
  centerValue: string;
  ariaLabel: string;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const nonZero = slices.filter((s) => s.value > 0);
  const activeSlice = nonZero.find((s) => s.id === activeId) ?? null;

  const radius = 56;
  const circumference = 2 * Math.PI * radius;
  const segments = nonZero.reduce<Array<SimpleDonutSlice & { dashLen: number; offset: number }>>((acc, slice) => {
    const prevUsed = acc.reduce((sum, item) => sum + item.dashLen, 0);
    const dashLen = totalValue > 0 ? (slice.value / totalValue) * circumference : 0;
    acc.push({ ...slice, dashLen, offset: prevUsed });
    return acc;
  }, []);

  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row sm:items-center">
      {/* Pure-SVG Donut */}
      <div className="relative h-40 w-40 shrink-0">
        <svg viewBox="0 0 160 160" className="h-full w-full -rotate-90" role="img" aria-label={ariaLabel}>
          <circle cx="80" cy="80" r={radius} fill="none" stroke="var(--surface2)" strokeWidth="22" />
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
                strokeWidth={isSelected ? 24 : 22}
                strokeDasharray={`${visibleLen} ${circumference}`}
                strokeDashoffset={-seg.offset}
                opacity={dimmed ? 0.35 : 1}
                className="cursor-pointer transition-opacity"
                onMouseEnter={() => setActiveId(seg.id)}
                onMouseLeave={() => setActiveId(null)}
                onClick={() => setActiveId((cur) => (cur === seg.id ? null : seg.id))}
              />
            );
          })}
        </svg>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 text-center">
          <span className="max-w-full truncate text-[10.5px] font-medium text-subtle">
            {activeSlice ? activeSlice.label : centerLabel}
          </span>
          <span className="rp tabular-nums mt-0.5 text-[13.5px] font-semibold leading-tight text-fg">
            {activeSlice ? activeSlice.valueText : centerValue}
          </span>
          {activeSlice && <span className="rp tabular-nums text-[11px] font-medium text-accent">{activeSlice.pct}%</span>}
        </div>
      </div>

      {/* Compact Legend */}
      <ul className="flex w-full min-w-0 flex-1 flex-col gap-1">
        {nonZero.map((s) => {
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
                  {s.sublabel && <span className="shrink-0 text-[11px] text-subtle">{s.sublabel}</span>}
                </span>
                <span className="rp tabular-nums flex shrink-0 items-center gap-2">
                  <span className="font-semibold text-fg">{s.valueText}</span>
                  <span className="w-8 text-right text-[11.5px] text-subtle">{s.pct}%</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/**
 * Unified Konsumsi (Consumption) modal with three clean tabs:
 * 1) Budget / Anggaran
 * 2) Purchases & Waste / Pembelian & Limbah (category donut, resource events, duplicates, segregation, report)
 * 3) Workload / Beban Kerja (compact summary, assigned-tasks donut, member progress list)
 */
export default function BudgetAnalyticsModal({
  state,
  now,
  initialTab = "budget",
  activeTab,
  onTabChange,
  onClose,
  onSendBudgetToChat,
  onSendResponsibilityToChat,
}: {
  state: AppState;
  now: number;
  initialTab?: AnalyticsTab;
  activeTab?: AnalyticsTab;
  onTabChange?: (tab: AnalyticsTab) => void;
  onClose: () => void;
  onSendBudgetToChat?: () => void;
  onSendResponsibilityToChat?: () => void;
}) {
  const lang = useLang();
  const [localTab, setLocalTab] = useState<AnalyticsTab>(initialTab);
  const tab = activeTab ?? localTab;
  const setTab = (next: AnalyticsTab) => {
    setLocalTab(next);
    onTabChange?.(next);
  };
  const [period, setPeriod] = useState<AnalyticsPeriod>("this_month");

  const syncStatus = useSyncExternalStore(
    subscribeSyncStatus,
    getSyncStatusSnapshot,
    getSyncStatusServerSnapshot,
  );

  const budgetInsight = useMemo(() => buildBudgetInsight(state, now, lang), [state, now, lang]);
  const consumption = useMemo(
    () => computeConsumptionAnalytics(state, now, period, lang),
    [state, now, period, lang],
  );
  const workload = useMemo(
    () => computeWorkloadAnalytics(state, now, period, lang),
    [state, now, period, lang],
  );

  const consumptionSlices: SimpleDonutSlice[] = useMemo(
    () =>
      consumption.activeCategories
        .filter((cat) => cat.spend > 0)
        .map((cat) => ({
          id: cat.id,
          label: lang === "en" ? cat.label : cat.idLabel,
          sublabel: cat.count > 1 ? `${cat.count}x` : undefined,
          value: cat.spend,
          valueText: formatRp(cat.spend),
          pct: cat.spendPct,
          hex: cat.hex,
        })),
    [consumption.activeCategories, lang],
  );

  const workloadSlices: SimpleDonutSlice[] = useMemo(
    () =>
      workload.members
        .filter((m) => m.assigned > 0)
        .map((m) => ({
          id: m.memberId,
          label: m.memberName,
          value: m.assigned,
          valueText: `${m.assigned} ${tr(lang, "tugas", m.assigned === 1 ? "task" : "tasks")}`,
          pct: m.shareOfHouseholdPct,
          hex: m.hex,
          textCls: m.nameColorCls || undefined,
        })),
    [workload.members, lang],
  );

  const primaryConsumptionInsight = consumption.insights[0] ?? null;

  const periodLabels: Record<AnalyticsPeriod, string> = {
    this_month: tr(lang, "Bulan Ini", "This Month"),
    last_3_months: tr(lang, "3 Bulan", "3 Months"),
    all_time: tr(lang, "Semua", "All"),
  };

  return (
    <Modal
      title={tr(lang, "Konsumsi", "Consumption")}
      subtitle={`${state.room.name || tr(lang, "Kamar", "Room")} · ${tr(
        lang,
        "Anggaran, utilitas & non-esensial, dan distribusi tugas",
        "Budget, utilities & non-essential, and workload distribution",
      )}`}
      maxWidth="lg"
      onClose={onClose}
      footer={
        tab === "budget" ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11.5px] text-subtle">
              {tr(
                lang,
                "Ringkasan otomatis dari catatan kamar (tanpa AI).",
                "Automatic summary from room records (no AI).",
              )}
            </span>
            {onSendBudgetToChat && (
              <button
                type="button"
                onClick={onSendBudgetToChat}
                className="btn btn-secondary btn-sm h-8 rounded-full px-3 text-xs"
              >
                <MessageSquarePlus size={13} />
                {tr(lang, "Kirim Ringkasan ke Chat", "Send Summary to Chat")}
              </button>
            )}
          </div>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4">
        {/* Top Control Row: 3 Internal Tabs + Date Filter */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            className="inline-flex w-full rounded-xl border border-line bg-surface2 p-1 sm:w-auto"
            role="tablist"
            aria-label={tr(lang, "Bagian Konsumsi", "Consumption Sections")}
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === "budget"}
              onClick={() => setTab("budget")}
              className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors sm:flex-initial ${
                tab === "budget" ? "bg-surface text-fg shadow-xs" : "text-muted hover:text-fg"
              }`}
            >
              <Wallet size={13} className={tab === "budget" ? "text-accent" : ""} />
              {tr(lang, "Anggaran", "Budget")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "consumption"}
              onClick={() => setTab("consumption")}
              className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors sm:flex-initial ${
                tab === "consumption" ? "bg-surface text-fg shadow-xs" : "text-muted hover:text-fg"
              }`}
            >
              <ShoppingBag size={13} className={tab === "consumption" ? "text-accent" : ""} />
              {tr(lang, "Utilitas & Non-Esensial", "Utilities & Non-Essential")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "workload"}
              onClick={() => setTab("workload")}
              className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors sm:flex-initial ${
                tab === "workload" ? "bg-surface text-fg shadow-xs" : "text-muted hover:text-fg"
              }`}
            >
              <Users size={13} className={tab === "workload" ? "text-accent" : ""} />
              {tr(lang, "Beban Kerja", "Workload")}
            </button>
          </div>

          <div className="flex items-center gap-2">
            {syncStatus === "connecting" && (
              <span className="inline-flex items-center gap-1 rounded-full bg-surface2 px-2 py-1 text-[11px] text-subtle">
                <Loader2 size={11} className="animate-spin" />
                {tr(lang, "Sinkron…", "Syncing…")}
              </span>
            )}
            {tab !== "budget" && (
              <div
                className="inline-flex rounded-lg border border-line bg-surface2 p-0.5"
                role="group"
                aria-label={tr(lang, "Filter periode waktu", "Time period filter")}
              >
                {PERIOD_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={period === opt.id}
                    onClick={() => setPeriod(opt.id)}
                    className={`rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
                      period === opt.id ? "bg-surface text-fg shadow-xs" : "text-muted hover:text-fg"
                    }`}
                  >
                    {periodLabels[opt.id]}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* ==================== TAB A: ANGGARAN (Budget & Projection) ==================== */}
        {tab === "budget" && (
          <div
            role="tabpanel"
            data-tutorial="tab-panel-budget"
            aria-label={tr(lang, "Tab Anggaran", "Budget Tab")}
            className="animate-rise flex flex-col gap-3.5"
          >
            <div className="rounded-2xl border border-line bg-surface2/50 p-3.5">
              <div className="mb-1.5 flex items-center justify-between gap-2 text-[11.5px] font-medium text-accent">
                <span className="flex items-center gap-1.5">
                  <BrandMark size={15} />
                  {tr(lang, "Ringkasan Anggaran Bulan Ini", "Monthly Budget Summary")}
                </span>
                {state.room.budget <= 0 && (
                  <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-medium text-muted">
                    {tr(lang, "Tanpa batas", "No cap")}
                  </span>
                )}
              </div>
              <RichText text={budgetInsight} members={state.members} />
              {(() => {
                const projSpend = consumption.projection.projectedSpend;
                if (projSpend === null) {
                  return (
                    <p
                      data-tutorial="consumption-projection"
                      className="mt-2 border-t border-line pt-2 text-[12px] font-medium text-muted"
                    >
                      {tr(
                        lang,
                        "Proyeksi akhir bulan: Belum cukup data (tersedia mulai tanggal 7)",
                        "End-of-month projection: Not enough data yet (available from day 7)",
                      )}
                    </p>
                  );
                }
                const hasCap = state.room.budget > 0;
                const projPct = hasCap ? Math.round((projSpend / state.room.budget) * 100) : null;
                const projColor =
                  projPct === null
                    ? "text-muted"
                    : projPct > 100
                      ? "text-bad"
                      : projPct >= 80
                        ? "text-warn"
                        : "text-ok";
                return (
                  <p
                    data-tutorial="consumption-projection"
                    className={`rp tabular-nums mt-2 border-t border-line pt-2 text-[12px] font-medium ${projColor}`}
                  >
                    {tr(
                      lang,
                      `Proyeksi akhir bulan: ${formatRp(projSpend)}`,
                      `End-of-month projection: ${formatRp(projSpend)}`,
                    )}
                    {projPct !== null
                      ? ` (${projPct}% ${tr(lang, "dari batas", "of cap")})`
                      : ` (${tr(lang, "Tanpa batas", "No cap")})`}
                  </p>
                );
              })()}
            </div>

            <div className="rounded-2xl border border-line bg-surface p-3.5">
              <BudgetChartCard state={state} now={now} embedded />
            </div>
          </div>
        )}

        {/* ==================== TAB B: UTILITAS & NON-ESENSIAL ==================== */}
        {tab === "consumption" && (
          <div
            role="tabpanel"
            data-tutorial="tab-panel-resources"
            aria-label={tr(lang, "Tab Utilitas & Non-Esensial", "Utilities & Non-Essential Tab")}
            className="animate-rise flex flex-col gap-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11.5px] text-muted">
                {tr(
                  lang,
                  "Memantau pengeluaran non-esensial serta pemakaian Amenitas, Air, dan Listrik kamar.",
                  "Tracks non-essential spending alongside room Amenities, Water, and Electricity usage.",
                )}
              </p>
              <button
                type="button"
                data-tutorial="responsibility-report"
                disabled={!onSendResponsibilityToChat}
                onClick={() => onSendResponsibilityToChat?.()}
                className="btn btn-secondary btn-sm h-8 shrink-0 rounded-full px-3 text-xs disabled:opacity-60"
              >
                <Leaf size={13} className="text-ok" />
                {tr(lang, "Ringkasan Utilitas & Non-Esensial", "Utilities & Non-Essential Summary")}
              </button>
            </div>

            {/* 1) Meter Penggunaan Non-Esensial */}
            {(() => {
              const ne = consumption.nonEssential;
              const isBoros = ne.status === "boros";
              const barPct = Math.max(0, Math.min(100, ne.shareOfSpendPct));
              return (
                <div className="rounded-2xl border border-line bg-surface p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-semibold text-fg">
                        {tr(lang, "Meter Penggunaan Non-Esensial", "Non-Essential Spending Meter")}
                      </p>
                      <p className="mt-0.5 text-[11px] text-subtle">
                        {tr(
                          lang,
                          "Pengeluaran tambahan (Lainnya) dibanding kebutuhan esensial kamar (Air, Listrik, Pangan, Kebersihan, Amenitas).",
                          "Extra spending (Other) vs. essential room needs (Water, Electricity, Food, Cleaning, Amenities).",
                        )}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                        isBoros ? "bg-bad-soft text-bad" : "bg-ok-soft text-ok"
                      }`}
                    >
                      {isBoros ? "Boros" : "Hemat"}
                    </span>
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-baseline justify-between gap-2">
                    <span className="rp tabular-nums text-base font-semibold text-fg">
                      {formatRp(ne.nonEssentialSpend)}
                    </span>
                    <span className="rp tabular-nums text-[11.5px] font-medium text-muted">
                      {ne.shareOfSpendPct}% {tr(lang, "dari total pengeluaran", "of total spend")}
                      {ne.shareOfBudgetPct !== null
                        ? ` · ${ne.shareOfBudgetPct}% ${tr(lang, "dari anggaran", "of budget")}`
                        : ""}
                    </span>
                  </div>

                  <div
                    className="mt-2 h-2 overflow-hidden rounded-full bg-surface2"
                    role="progressbar"
                    aria-label={tr(lang, "Persentase penggunaan non-esensial", "Non-essential spending percentage")}
                    aria-valuenow={barPct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className={`h-full rounded-full bg-gradient-to-r ${
                        isBoros ? "from-rose-500 to-red-600" : "from-emerald-500 to-teal-500"
                      }`}
                      style={{ width: `${barPct}%` }}
                    />
                  </div>

                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-subtle">
                    <span className="rp tabular-nums">
                      {tr(lang, "Kebutuhan esensial:", "Essential needs:")}{" "}
                      <strong className="font-medium text-fg">{formatRp(ne.essentialSpend)}</strong>
                    </span>
                    <span>
                      {isBoros
                        ? tr(lang, "Melebihi batas wajar 20% non-esensial", "Exceeds 20% non-essential threshold")
                        : tr(lang, "Terkendali di bawah batas 20%", "Within healthy 20% threshold")}
                    </span>
                  </div>
                </div>
              );
            })()}

            {/* 2) Pemakaian Amenitas & Utilitas */}
            <div
              data-tutorial="consumption-resources"
              className="rounded-2xl border border-line bg-surface p-3.5 text-xs"
            >
              <p className="font-semibold text-fg">
                {tr(lang, "Pemakaian Amenitas & Utilitas", "Amenities & Utilities Usage")}
              </p>
              <p className="mt-0.5 text-[11px] text-subtle">
                {tr(
                  lang,
                  "Frekuensi pengisian ulang / pembelian serta total belanja fasilitas bersama kamar.",
                  "Refill/purchase frequency and total spend for shared room utilities and amenities.",
                )}
              </p>
              <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-3">
                {consumption.utilityAmenityUsage.map((u) => (
                  <div
                    key={u.category}
                    className="rounded-xl border border-line bg-surface2/55 px-3 py-2.5"
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="flex items-center gap-1.5 font-medium text-fg">
                        <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: u.hex }} />
                        {u.label}
                      </span>
                      <span className="rp rounded-full bg-surface px-2 py-0.5 text-[10.5px] font-semibold text-muted ring-1 ring-inset ring-[var(--line)]">
                        {u.count}×
                      </span>
                    </div>
                    <p className="rp tabular-nums mt-1.5 text-[13.5px] font-semibold text-fg">{formatRp(u.totalSpend)}</p>
                  </div>
                ))}
              </div>
              <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-2 text-[11.5px] text-muted">
                <span className="font-medium text-subtle">
                  {tr(lang, "Transaksi per penghuni:", "Purchases by roommate:")}
                </span>
                {state.members.map((m) => (
                  <span key={m.id} className="rp">
                    <span className={`font-medium ${memberNameColorClass(state.members, m.id, "text-fg")}`}>
                      {m.name}
                    </span>{" "}
                    {consumption.perMemberCounts[m.id] ?? 0}×
                  </span>
                ))}
              </div>
            </div>

            {consumption.purchaseCount === 0 ? (
              <>
                <div
                  data-tutorial="consumption-duplicates"
                  className="flex items-center gap-2 rounded-xl border border-line bg-surface2/40 px-3.5 py-2 text-xs text-muted"
                >
                  <AlertTriangle size={13} className="shrink-0 text-subtle" />
                  <span>
                    {tr(lang, "Tidak ada pembelian berulang dalam 7 hari terakhir.", "No repeat purchases recorded in the last 7 days.")}
                  </span>
                </div>

                {/* Single clean empty message */}
                <div className="rounded-2xl border border-dashed border-line bg-surface2/40 px-4 py-8 text-center">
                  <ShoppingBag size={20} className="mx-auto text-subtle" />
                  <p className="mt-2 text-sm font-medium text-fg">
                    {tr(lang, "Belum ada catatan pembelian pada periode ini.", "No purchases recorded in this period.")}
                  </p>
                </div>
              </>
            ) : (
              <>
                {/* Primary Visualization: Single Category Donut */}
                <div className="rounded-2xl border border-line bg-surface p-4">
                  <SimpleDonut
                    slices={consumptionSlices}
                    totalValue={consumption.totalSpend}
                    centerLabel={tr(lang, "Total Belanja", "Total Spend")}
                    centerValue={formatRp(consumption.totalSpend)}
                    ariaLabel={tr(lang, "Diagram donat pengeluaran per kategori pembelian", "Spending by purchase category donut chart")}
                  />
                </div>

                {/* Duplicate Purchase Warnings (7-day rolling window) */}
                {consumption.duplicatePurchases.length > 0 ? (
                  <div
                    data-tutorial="consumption-duplicates"
                    className="space-y-1.5 rounded-xl border border-amber-500/35 bg-warn-soft/70 px-3.5 py-2.5 text-xs text-warn"
                  >
                    {consumption.duplicatePurchases.map((dup) => (
                      <div key={dup.choreId ?? dup.choreName} className="rp tabular-nums flex items-center gap-2 font-medium">
                        <AlertTriangle size={14} className="shrink-0" />
                        <span>
                          {tr(
                            lang,
                            `${dup.choreName}: tercatat ${dup.count}× dalam 7 hari terakhir (${formatRp(dup.totalSpend)})`,
                            `${dup.choreName}: ${dup.count}× logged in the last 7 days (${formatRp(dup.totalSpend)})`,
                          )}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div
                    data-tutorial="consumption-duplicates"
                    className="flex items-center gap-2 rounded-xl border border-line bg-surface2/40 px-3.5 py-2 text-xs text-muted"
                  >
                    <AlertTriangle size={13} className="shrink-0 text-subtle" />
                    <span>
                      {tr(
                        lang,
                        "Tidak ada pembelian berulang dalam 7 hari terakhir.",
                        "No repeat purchases recorded in the last 7 days.",
                      )}
                    </span>
                  </div>
                )}

                {/* At Most ONE Concise Insight */}
                {primaryConsumptionInsight && (
                  <p className="flex items-start gap-2 rounded-xl border border-line bg-surface2/40 px-3.5 py-2.5 text-[12.5px] leading-relaxed text-prose">
                    <BrandMark size={15} className="mt-0.5" />
                    <span>{primaryConsumptionInsight}</span>
                  </p>
                )}
              </>
            )}
          </div>
        )}

        {/* ==================== TAB C: WORKLOAD (Simplified) ==================== */}
        {tab === "workload" && (
          <div
            role="tabpanel"
            data-tutorial="tab-panel-workload"
            aria-label={tr(lang, "Tab Beban Kerja", "Workload Tab")}
            className="animate-rise flex flex-col gap-3.5"
          >
            {workload.totalAssigned === 0 && workload.unassignedTasks.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-line bg-surface2/40 px-4 py-8 text-center">
                <Users size={20} className="mx-auto text-subtle" />
                <p className="mt-2 text-sm font-medium text-fg">
                  {tr(lang, "Belum ada tugas atau penyelesaian tercatat pada periode ini", "No tasks or completions recorded in this period")}
                </p>
                <p className="mx-auto mt-1 max-w-sm text-xs text-muted">
                  {tr(
                    lang,
                    "Tambahkan daftar tugas di Pengaturan Kamar agar distribusi penugasan terlihat di sini.",
                    "Add tasks in Room Settings to view assignment distribution here.",
                  )}
                </p>
              </div>
            ) : (
              <>
                {/* One Compact Summary Strip */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface2/60 px-3.5 py-2.5">
                  <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                    <span className="rp text-base font-semibold text-fg">
                      {workload.householdCompletionRate}%
                    </span>
                    <span className="rp text-xs text-muted">
                      {workload.totalCompleted}/{workload.totalAssigned} {tr(lang, "tugas selesai", "tasks completed")}
                    </span>
                  </div>
                  <span
                    className={`rp rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                      workload.totalOverdue > 0 ? "bg-bad-soft text-bad" : "bg-ok-soft text-ok"
                    }`}
                  >
                    {workload.totalOverdue > 0
                      ? tr(lang, `${workload.totalOverdue} terlambat`, `${workload.totalOverdue} overdue`)
                      : tr(lang, "0 terlambat", "0 overdue")}
                  </span>
                </div>

                {/* Primary Visualization: Single Assigned-Tasks Donut */}
                {workloadSlices.length > 0 && (
                  <div className="rounded-2xl border border-line bg-surface p-4">
                    <SimpleDonut
                      slices={workloadSlices}
                      totalValue={workload.totalAssigned}
                      centerLabel={tr(lang, "Total Tugas", "Total Tasks")}
                      centerValue={String(workload.totalAssigned)}
                      ariaLabel={tr(lang, "Diagram donat distribusi penugasan per penghuni", "Task assignment distribution donut chart")}
                    />
                  </div>
                )}

                {/* Compact Individual Completion List */}
                {workload.members.length > 0 && (
                  <div className="rounded-2xl border border-line bg-surface px-4 py-3">
                    <ul className="divide-y divide-[var(--line)]">
                      {workload.members.map((m) => (
                        <li key={m.memberId} className="py-2.5 first:pt-0.5 last:pb-0.5">
                          <div className="flex items-center justify-between gap-2 text-[13px]">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <span className={`truncate font-medium ${m.nameColorCls || "text-fg"}`}>
                                {m.memberName}
                              </span>
                              {m.away && (
                                <span className="shrink-0 rounded-full bg-surface2 px-1.5 py-0.5 text-[10px] text-subtle">
                                  {tr(lang, "Pergi", "Away")}
                                </span>
                              )}
                            </div>
                            <div className="rp flex shrink-0 items-center gap-2 text-xs">
                              {m.overdue > 0 && (
                                <span className="rounded-full bg-bad-soft px-2 py-0.5 text-[10.5px] font-medium text-bad">
                                  {m.overdue} {tr(lang, "terlambat", "overdue")}
                                </span>
                              )}
                              <span className="font-medium text-fg">
                                {m.completed}/{m.assigned}
                              </span>
                            </div>
                          </div>
                          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-surface2">
                            <div
                              className="h-full rounded-full"
                              style={{
                                width: `${m.completionPct}%`,
                                backgroundColor: m.hex,
                              }}
                            />
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Overdue details ONLY when there are overdue tasks */}
                {workload.overdueItems.length > 0 && (
                  <div className="rounded-xl border border-line bg-surface2/50 px-3.5 py-2.5">
                    <p className="text-[11.5px] font-medium text-bad">
                      {tr(lang, "Tugas melewati jadwal", "Overdue tasks")} ({workload.overdueItems.length})
                    </p>
                    <ul className="mt-1.5 flex flex-col gap-1 text-xs text-muted">
                      {workload.overdueItems.map((item) => (
                        <li key={item.choreId} className="flex items-center justify-between gap-2">
                          <span className="min-w-0 truncate">
                            <strong className="font-medium text-fg">{item.choreName}</strong> ·{" "}
                            <span className={item.assigneeColorCls || ""}>{item.assigneeName}</span> (
                            {formatShortIndoDate(item.dueDateStr, lang)})
                          </span>
                          <span className="rp shrink-0 text-[11px] font-medium text-bad">
                            +{item.daysOverdue} {tr(lang, "hr", "d")}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {/* Unassigned tasks notice ONLY when present */}
                {workload.unassignedTasks.length > 0 && (
                  <div className="flex items-start gap-2 rounded-xl border border-line bg-surface2/50 px-3.5 py-2.5 text-xs text-muted">
                    <AlertTriangle size={13} className="mt-0.5 shrink-0 text-warn" />
                    <span>
                      {tr(
                        lang,
                        `${workload.unassignedTasks.length} tugas tanpa penanggung jawab aktif: `,
                        `${workload.unassignedTasks.length} unassigned ${workload.unassignedTasks.length === 1 ? "task" : "tasks"}: `,
                      )}
                      {workload.unassignedTasks.map((u) => u.choreName).join(", ")}.
                    </span>
                  </div>
                )}

                {/* Small explanatory note */}
                <p className="text-[11px] text-subtle">
                  {tr(
                    lang,
                    "Distribusi berdasarkan jumlah penugasan tercatat, bukan estimasi beban fisik.",
                    "Distribution is based on recorded task assignments, not estimated physical effort.",
                  )}
                </p>
              </>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
