"use client";

import { useMemo, useState, useSyncExternalStore } from "react";
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Clock,
  Loader2,
  MessageSquarePlus,
  ShoppingBag,
  Sparkles,
  TrendingDown,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import { BudgetChartCard } from "./ChatCards";
import RichText from "./RichText";
import { Modal } from "./ui";
import {
  type AnalyticsPeriod,
  buildBudgetInsight,
  computeConsumptionAnalytics,
  computeWorkloadAnalytics,
} from "@/lib/analytics";
import { formatRp } from "@/lib/format";
import { formatShortIndoDate } from "@/lib/rotation";
import { getSyncStatusServerSnapshot, getSyncStatusSnapshot, subscribeSyncStatus } from "@/lib/storage";
import type { AppState } from "@/lib/types";

export type AnalyticsTab = "budget" | "consumption" | "workload";

const PERIOD_OPTIONS: Array<{ id: AnalyticsPeriod; label: string }> = [
  { id: "this_month", label: "Bulan Ini" },
  { id: "last_3_months", label: "3 Bulan" },
  { id: "all_time", label: "Semua" },
];

function formatCompactRp(amount: number): string {
  if (amount <= 0) return "0";
  if (amount >= 1_000_000) {
    const jt = amount / 1_000_000;
    return `${jt % 1 === 0 ? jt.toFixed(0) : jt.toFixed(1)}jt`;
  }
  if (amount >= 1_000) {
    return `${Math.round(amount / 1_000)}rb`;
  }
  return String(amount);
}

/**
 * Unified Budget & Analytics modal with three cohesive internal tabs:
 * 1) Budget (preserves existing monthly budget, pie chart, progress, and Indonesian insights)
 * 2) Consumption (deterministic household purchasing analytics across 7 categories)
 * 3) Workload (Workload Distribution / Responsibility Balance across roommates)
 */
export default function BudgetAnalyticsModal({
  state,
  now,
  initialTab = "budget",
  onClose,
  onSendBudgetToChat,
}: {
  state: AppState;
  now: number;
  initialTab?: AnalyticsTab;
  onClose: () => void;
  onSendBudgetToChat: () => void;
}) {
  const [tab, setTab] = useState<AnalyticsTab>(initialTab);
  const [period, setPeriod] = useState<AnalyticsPeriod>("this_month");
  const [hoveredMonthKey, setHoveredMonthKey] = useState<string | null>(null);
  const [hoveredTrendKey, setHoveredTrendKey] = useState<string | null>(null);

  const syncStatus = useSyncExternalStore(
    subscribeSyncStatus,
    getSyncStatusSnapshot,
    getSyncStatusServerSnapshot,
  );

  const budgetInsight = useMemo(() => buildBudgetInsight(state, now), [state, now]);
  const consumption = useMemo(
    () => computeConsumptionAnalytics(state, now, period),
    [state, now, period],
  );
  const workload = useMemo(
    () => computeWorkloadAnalytics(state, now, period),
    [state, now, period],
  );

  const maxTrendSpend = useMemo(
    () => Math.max(1, ...consumption.monthlyTrend.map((m) => m.spend)),
    [consumption.monthlyTrend],
  );
  const hasAnyTrendSpend = consumption.monthlyTrend.some((m) => m.spend > 0);
  const hoveredMonth = consumption.monthlyTrend.find((m) => m.monthKey === hoveredMonthKey) ?? null;

  const maxFreqCount = useMemo(
    () => Math.max(1, ...consumption.activeCategories.map((c) => c.count)),
    [consumption.activeCategories],
  );

  const maxMemberAssigned = useMemo(
    () => Math.max(1, ...workload.members.map((m) => m.assigned)),
    [workload.members],
  );
  const maxTrendCompleted = useMemo(
    () => Math.max(1, ...workload.completionTrend.map((p) => p.completed)),
    [workload.completionTrend],
  );
  const hasAnyTrendCompleted = workload.completionTrend.some((p) => p.completed > 0);
  const hoveredTrend = workload.completionTrend.find((p) => p.key === hoveredTrendKey) ?? null;

  return (
    <Modal
      title="Budget & Analytics"
      subtitle={`${state.room.name || "Kamar"} · Budget, pembelian rumah tangga, dan distribusi tugas`}
      maxWidth="xl"
      onClose={onClose}
      footer={
        tab === "budget" ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11.5px] text-subtle">
              Dihitung otomatis dari catatan pengeluaran bulan ini
            </span>
            <button
              type="button"
              onClick={onSendBudgetToChat}
              className="btn btn-secondary btn-sm h-8 rounded-full px-3 text-xs"
            >
              <MessageSquarePlus size={13} />
              Kirim Ringkasan ke Chat
            </button>
          </div>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-4">
        {/* Top Control Row: 3 Internal Tabs + Period Filter (Consumption/Workload) */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div
            className="inline-flex w-full rounded-xl border border-line bg-surface2 p-1 sm:w-auto"
            role="tablist"
            aria-label="Bagian Budget & Analytics"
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
              Budget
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
              Consumption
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
              Workload
            </button>
          </div>

          <div className="flex items-center gap-2">
            {syncStatus === "connecting" && (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-surface2 px-2.5 py-1 text-[11px] text-subtle">
                <Loader2 size={11} className="animate-spin" />
                Menyinkronkan…
              </span>
            )}
            {tab !== "budget" && (
              <div
                className="inline-flex rounded-lg border border-line bg-surface2 p-0.5"
                role="group"
                aria-label="Filter periode waktu"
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
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* ==================== TAB A: BUDGET ==================== */}
        {tab === "budget" && (
          <div role="tabpanel" aria-label="Tab Budget" className="animate-rise flex flex-col gap-4">
            {!state.room.budgetEnabled && (
              <div className="rounded-xl border border-line bg-surface2 px-3.5 py-2.5 text-xs text-muted">
                Batas budget bulanan sedang dinonaktifkan di Pengaturan Kamar. Pengeluaran tercatat bulan ini tetap ditampilkan di bawah.
              </div>
            )}

            <div className="rounded-2xl border border-line bg-surface2/50 p-3.5 sm:p-4">
              <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-medium text-accent">
                <Sparkles size={12} />
                Ringkasan Budget Bulan Ini
              </div>
              <RichText text={budgetInsight} members={state.members} />
            </div>

            <div className="rounded-2xl border border-line bg-surface p-3.5 sm:p-4">
              <BudgetChartCard state={state} now={now} embedded />
            </div>
          </div>
        )}

        {/* ==================== TAB B: CONSUMPTION ==================== */}
        {tab === "consumption" && (
          <div role="tabpanel" aria-label="Tab Consumption" className="animate-rise flex flex-col gap-4">
            {/* KPI Summary Cards */}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-xl border border-line bg-surface2 p-3">
                <p className="text-[11px] font-medium text-subtle">Total Belanja</p>
                <p className="rp mt-1 truncate text-base font-semibold text-fg">
                  {formatRp(consumption.totalSpend)}
                </p>
                <p className="mt-0.5 text-[11px] text-muted">
                  {consumption.verifiedReceiptCount} dgn bukti
                </p>
              </div>

              <div className="rounded-xl border border-line bg-surface2 p-3">
                <p className="text-[11px] font-medium text-subtle">Pembelian Selesai</p>
                <p className="rp mt-1 text-base font-semibold text-fg">{consumption.purchaseCount}</p>
                <p className="mt-0.5 text-[11px] text-muted">
                  {consumption.activeCategories.length} kategori aktif
                </p>
              </div>

              <div className="rounded-xl border border-line bg-surface2 p-3">
                <p className="text-[11px] font-medium text-subtle">Rata-rata / Beli</p>
                <p className="rp mt-1 truncate text-base font-semibold text-fg">
                  {consumption.purchaseCount > 0 ? formatRp(consumption.averagePurchase) : "—"}
                </p>
                <p className="mt-0.5 text-[11px] text-muted">Per transaksi</p>
              </div>

              <div className="rounded-xl border border-line bg-surface2 p-3">
                <p className="text-[11px] font-medium text-subtle">vs Bulan Lalu</p>
                {consumption.previousMonthComparison.hasComparison &&
                consumption.previousMonthComparison.deltaPct !== null ? (
                  <>
                    <p
                      className={`rp mt-1 flex items-center gap-1 text-base font-semibold ${
                        consumption.previousMonthComparison.deltaSpend > 0
                          ? "text-warn"
                          : consumption.previousMonthComparison.deltaSpend < 0
                            ? "text-ok"
                            : "text-fg"
                      }`}
                    >
                      {consumption.previousMonthComparison.deltaSpend > 0 ? (
                        <TrendingUp size={14} />
                      ) : consumption.previousMonthComparison.deltaSpend < 0 ? (
                        <TrendingDown size={14} />
                      ) : null}
                      {consumption.previousMonthComparison.deltaSpend > 0 ? "+" : ""}
                      {consumption.previousMonthComparison.deltaPct}%
                    </p>
                    <p className="rp mt-0.5 truncate text-[11px] text-muted">
                      {consumption.previousMonthComparison.prevMonthLabel}:{" "}
                      {formatRp(consumption.previousMonthComparison.prevMonthSpend)}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="mt-1 text-sm font-semibold text-muted">—</p>
                    <p className="mt-0.5 text-[11px] text-subtle">Belum ada data lalu</p>
                  </>
                )}
              </div>
            </div>

            {/* Data-backed Indonesian Insights */}
            {consumption.insights.length > 0 && (
              <div className="rounded-2xl border border-line bg-surface2/50 p-3.5">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[11.5px] font-medium text-accent">
                    <Sparkles size={12} />
                    Insight Pembelian Rumah Tangga
                  </span>
                  <span className="text-[10.5px] text-subtle">
                    Berdasarkan catatan belanja &amp; struk kamar
                  </span>
                </div>
                <ul className="flex flex-col gap-1.5 text-[13px] leading-relaxed text-prose">
                  {consumption.insights.map((line, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span aria-hidden="true" className="mt-[0.55em] h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {consumption.purchaseCount === 0 ? (
              <div className="rounded-2xl border border-dashed border-line bg-surface2/40 px-4 py-8 text-center">
                <ShoppingBag size={22} className="mx-auto text-subtle" />
                <p className="mt-2 text-sm font-medium text-fg">
                  Belum ada catatan pembelian pada periode ini
                </p>
                <p className="mx-auto mt-1 max-w-md text-xs text-muted">
                  Selesaikan tugas berbayar atau catat transaksi lewat Catat Aktivitas untuk melihat rincian belanja listrik, air minum, gas, dan perlengkapan kamar secara otomatis.
                </p>
              </div>
            ) : (
              <>
                {/* 1. Category Spending Breakdown */}
                <div className="rounded-2xl border border-line bg-surface p-3.5 sm:p-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-fg">Pengeluaran per Kategori Pembelian</h3>
                    <span className="rp text-[11.5px] text-subtle">{formatRp(consumption.totalSpend)}</span>
                  </div>

                  {/* Proportional Stacked Bar */}
                  <div
                    className="mt-3 flex h-2.5 w-full overflow-hidden rounded-full bg-surface2"
                    aria-label="Proporsi pengeluaran per kategori"
                  >
                    {consumption.activeCategories.map((cat) => (
                      <div
                        key={cat.id}
                        title={`${cat.label} (${cat.idLabel}): ${formatRp(cat.spend)} (${cat.spendPct}%)`}
                        style={{
                          width: `${Math.max(2, cat.spendPct)}%`,
                          backgroundColor: cat.hex,
                        }}
                        className="h-full transition-all duration-300 first:rounded-l-full last:rounded-r-full"
                      />
                    ))}
                  </div>

                  <ul className="mt-3 divide-y divide-[var(--line)]">
                    {consumption.activeCategories.map((cat) => (
                      <li key={cat.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-1 last:pb-0">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: cat.hex }}
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <p className="truncate text-[13px] font-medium text-fg">{cat.label}</p>
                            <p className="text-[11px] text-subtle">
                              {cat.idLabel} · {cat.count}x pembelian
                            </p>
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2.5">
                          {cat.deltaPct !== null && (
                            <span
                              className={`rp rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                                (cat.deltaSpend ?? 0) > 0
                                  ? "bg-warn-soft text-warn"
                                  : (cat.deltaSpend ?? 0) < 0
                                    ? "bg-ok-soft text-ok"
                                    : "bg-surface2 text-subtle"
                              }`}
                            >
                              {(cat.deltaSpend ?? 0) > 0 ? "+" : ""}
                              {cat.deltaPct}% vs bln lalu
                            </span>
                          )}
                          <div className="text-right">
                            <p className="rp text-[13px] font-semibold text-fg">{formatRp(cat.spend)}</p>
                            <p className="rp text-[11px] text-subtle">{cat.spendPct}%</p>
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>

                {/* 2. Monthly Expenditure Trend + 3. Purchase Frequency Comparison */}
                <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                  {/* Monthly Trend Pure-SVG Bar Chart */}
                  <div className="rounded-2xl border border-line bg-surface p-3.5 sm:p-4">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="flex items-center gap-1.5 text-xs font-semibold text-fg">
                        <BarChart3 size={13} className="text-accent" />
                        Tren Pengeluaran 6 Bulan
                      </h3>
                      <span className="rp text-[11px] text-muted">
                        {hoveredMonth
                          ? `${hoveredMonth.label}: ${formatRp(hoveredMonth.spend)} (${hoveredMonth.count}x)`
                          : "WIB"}
                      </span>
                    </div>

                    {!hasAnyTrendSpend ? (
                      <p className="py-8 text-center text-xs text-subtle">Belum ada data tren bulanan.</p>
                    ) : (
                      <div className="mt-3">
                        <svg
                          viewBox="0 0 300 132"
                          className="h-36 w-full overflow-visible"
                          role="img"
                          aria-label="Grafik tren pengeluaran 6 bulan terakhir"
                        >
                          {/* Baseline */}
                          <line x1="8" y1="104" x2="292" y2="104" stroke="var(--line)" strokeWidth="1" />
                          {consumption.monthlyTrend.map((pt, i) => {
                            const slotW = 284 / consumption.monthlyTrend.length;
                            const barW = Math.min(28, slotW - 14);
                            const x = 8 + i * slotW + (slotW - barW) / 2;
                            const maxH = 74;
                            const h = pt.spend > 0 ? Math.max(6, Math.round((pt.spend / maxTrendSpend) * maxH)) : 3;
                            const y = 104 - h;
                            const isCurrent = i === consumption.monthlyTrend.length - 1;
                            const isHover = hoveredMonthKey === pt.monthKey;
                            return (
                              <g
                                key={pt.monthKey}
                                className="cursor-pointer"
                                onMouseEnter={() => setHoveredMonthKey(pt.monthKey)}
                                onMouseLeave={() => setHoveredMonthKey(null)}
                                onClick={() =>
                                  setHoveredMonthKey((cur) => (cur === pt.monthKey ? null : pt.monthKey))
                                }
                              >
                                <rect
                                  x={x}
                                  y={y}
                                  width={barW}
                                  height={h}
                                  rx="5"
                                  fill={
                                    pt.spend === 0
                                      ? "var(--surface2)"
                                      : isCurrent || isHover
                                        ? "var(--accent)"
                                        : "#0ea5e9"
                                  }
                                  opacity={hoveredMonthKey && !isHover ? 0.45 : pt.spend > 0 ? 0.92 : 0.7}
                                />
                                {pt.spend > 0 && (
                                  <text
                                    x={x + barW / 2}
                                    y={y - 5}
                                    textAnchor="middle"
                                    fontSize="9"
                                    fill="var(--muted)"
                                  >
                                    {formatCompactRp(pt.spend)}
                                  </text>
                                )}
                                <text
                                  x={x + barW / 2}
                                  y="120"
                                  textAnchor="middle"
                                  fontSize="9.5"
                                  fontWeight={isCurrent ? "600" : "400"}
                                  fill={isCurrent ? "var(--fg)" : "var(--subtle)"}
                                >
                                  {pt.label}
                                </text>
                              </g>
                            );
                          })}
                        </svg>
                      </div>
                    )}
                  </div>

                  {/* Purchase Frequency Comparison */}
                  <div className="rounded-2xl border border-line bg-surface p-3.5 sm:p-4">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-fg">Frekuensi Pembelian per Kategori</h3>
                      <span className="rp text-[11px] text-subtle">{consumption.purchaseCount} total</span>
                    </div>

                    <ul className="mt-3 flex flex-col gap-2.5">
                      {[...consumption.activeCategories]
                        .sort((a, b) => b.count - a.count || b.spend - a.spend)
                        .map((cat) => {
                          const widthPct = Math.max(8, Math.round((cat.count / maxFreqCount) * 100));
                          return (
                            <li key={cat.id} className="flex flex-col gap-1">
                              <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="truncate font-medium text-fg">{cat.idLabel}</span>
                                <span className="rp shrink-0 text-muted">
                                  {cat.count}x <span className="text-subtle">({cat.countPct}%)</span>
                                </span>
                              </div>
                              <div className="h-2 w-full overflow-hidden rounded-full bg-surface2">
                                <div
                                  className="h-full rounded-full transition-all duration-300"
                                  style={{ width: `${widthPct}%`, backgroundColor: cat.hex }}
                                />
                              </div>
                            </li>
                          );
                        })}
                    </ul>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* ==================== TAB C: WORKLOAD ==================== */}
        {tab === "workload" && (
          <div role="tabpanel" aria-label="Tab Workload Distribution" className="animate-rise flex flex-col gap-4">
            <p className="text-xs text-muted">
              <strong className="font-semibold text-fg">Workload Distribution</strong> · Transparansi pembagian tugas berdasarkan penugasan &amp; penyelesaian tercatat (jumlah tugas tidak selalu mencerminkan tingkat beban fisik).
            </p>

            {/* KPI Summary Cards */}
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-xl border border-line bg-surface2 p-3">
                <p className="text-[11px] font-medium text-subtle">Penyelesaian Kamar</p>
                <p className="rp mt-1 text-base font-semibold text-fg">{workload.householdCompletionRate}%</p>
                <p className="rp mt-0.5 text-[11px] text-muted">
                  {workload.totalCompleted} / {workload.totalAssigned} tugas
                </p>
              </div>

              <div className="rounded-xl border border-line bg-surface2 p-3">
                <p className="text-[11px] font-medium text-subtle">Selesai</p>
                <p className="rp mt-1 text-base font-semibold text-ok">{workload.totalCompleted}</p>
                <p className="mt-0.5 text-[11px] text-muted">Tercatat selesai</p>
              </div>

              <div className="rounded-xl border border-line bg-surface2 p-3">
                <p className="text-[11px] font-medium text-subtle">Aktif / Menunggu</p>
                <p className="rp mt-1 text-base font-semibold text-fg">{workload.totalPending}</p>
                <p className="mt-0.5 text-[11px] text-muted">Giliran berjalan</p>
              </div>

              <div className="rounded-xl border border-line bg-surface2 p-3">
                <p className="text-[11px] font-medium text-subtle">Terlambat</p>
                <p
                  className={`rp mt-1 text-base font-semibold ${
                    workload.totalOverdue > 0 ? "text-bad" : "text-ok"
                  }`}
                >
                  {workload.totalOverdue}
                </p>
                <p className="mt-0.5 text-[11px] text-muted">
                  {workload.totalOverdue > 0 ? "Melewati jadwal" : "Semua tepat waktu"}
                </p>
              </div>
            </div>

            {/* Factual Indonesian Insights */}
            {workload.insights.length > 0 && (
              <div className="rounded-2xl border border-line bg-surface2/50 p-3.5">
                <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] font-medium text-accent">
                  <Sparkles size={12} />
                  Ringkasan Responsibility Balance
                </div>
                <ul className="flex flex-col gap-1.5 text-[13px] leading-relaxed text-prose">
                  {workload.insights.map((line, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span aria-hidden="true" className="mt-[0.55em] h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {workload.totalAssigned === 0 && workload.unassignedTasks.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-line bg-surface2/40 px-4 py-8 text-center">
                <Users size={22} className="mx-auto text-subtle" />
                <p className="mt-2 text-sm font-medium text-fg">
                  Belum ada tugas atau penyelesaian tercatat pada periode ini
                </p>
                <p className="mx-auto mt-1 max-w-md text-xs text-muted">
                  Tambahkan daftar tugas di Pengaturan Kamar agar distribusi tanggung jawab antar penghuni terlihat di sini.
                </p>
              </div>
            ) : (
              <>
                {/* 1. Assigned vs Completed Chart + 2. Roommate Workload Comparison */}
                <div className="rounded-2xl border border-line bg-surface p-3.5 sm:p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-semibold text-fg">
                      Ditugaskan vs Selesai per Penghuni
                    </h3>
                    <div className="flex items-center gap-3 text-[11px] text-subtle">
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-accent" aria-hidden="true" />
                        Selesai
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <span className="h-2 w-2 rounded-full bg-surface2 ring-1 ring-inset ring-[var(--line-strong)]" aria-hidden="true" />
                        Total Ditugaskan
                      </span>
                    </div>
                  </div>

                  {workload.members.length === 0 ? (
                    <p className="py-5 text-center text-xs text-subtle">Belum ada penghuni terdaftar.</p>
                  ) : (
                    <ul className="mt-3 divide-y divide-[var(--line)]">
                      {workload.members.map((m) => {
                        const assignedWidth =
                          m.assigned > 0 ? Math.max(8, Math.round((m.assigned / maxMemberAssigned) * 100)) : 0;
                        const completedRatio = m.assigned > 0 ? Math.round((m.completed / m.assigned) * 100) : 0;
                        return (
                          <li key={m.memberId} className="py-3 first:pt-1 last:pb-0">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2">
                                <span
                                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                                  style={{ backgroundColor: m.hex }}
                                  aria-hidden="true"
                                />
                                <span className={`truncate text-[13.5px] font-semibold ${m.nameColorCls || "text-fg"}`}>
                                  {m.memberName}
                                </span>
                                {m.away && (
                                  <span className="rounded-full bg-surface2 px-2 py-0.5 text-[10px] text-subtle">
                                    Sedang Pergi
                                  </span>
                                )}
                              </div>
                              <div className="rp flex flex-wrap items-center gap-2 text-[11.5px]">
                                <span className="font-semibold text-fg">
                                  {m.completed}/{m.assigned} selesai ({m.completionPct}%)
                                </span>
                                <span className="rounded-full bg-surface2 px-2 py-0.5 text-[10.5px] text-muted">
                                  Porsi kamar: {m.shareOfHouseholdPct}%
                                </span>
                              </div>
                            </div>

                            {/* Dual Assigned vs Completed Bar */}
                            <div className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-surface2">
                              {assignedWidth > 0 && (
                                <div
                                  className="relative h-full overflow-hidden rounded-full"
                                  style={{
                                    width: `${assignedWidth}%`,
                                    backgroundColor: `${m.hex}33`,
                                  }}
                                >
                                  <div
                                    className="h-full rounded-full transition-all duration-300"
                                    style={{
                                      width: `${completedRatio}%`,
                                      backgroundColor: m.hex,
                                    }}
                                  />
                                </div>
                              )}
                            </div>

                            {/* Micro-breakdown per roommate */}
                            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-muted">
                              <span>Ditugaskan: {m.assigned}</span>
                              <span className="text-ok">Selesai: {m.completed}</span>
                              <span>Menunggu: {m.pending}</span>
                              <span className={m.overdue > 0 ? "font-medium text-bad" : "text-subtle"}>
                                Terlambat: {m.overdue}
                              </span>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                {/* 3. Overdue Task Overview + 4. Completion Trend Over Time */}
                <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
                  {/* Overdue Task Overview */}
                  <div className="rounded-2xl border border-line bg-surface p-3.5 sm:p-4">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="flex items-center gap-1.5 text-xs font-semibold text-fg">
                        <Clock size={13} className={workload.overdueItems.length > 0 ? "text-bad" : "text-ok"} />
                        Ringkasan Tugas Terlambat
                      </h3>
                      <span className="rp text-[11px] text-subtle">{workload.overdueItems.length} tugas</span>
                    </div>

                    {workload.overdueItems.length === 0 ? (
                      <div className="mt-3 flex items-center gap-2 rounded-xl bg-ok-soft/70 px-3 py-3 text-xs font-medium text-ok">
                        <CheckCircle2 size={14} className="shrink-0" />
                        Tidak ada tugas rutin yang melewati jadwal saat ini.
                      </div>
                    ) : (
                      <ul className="mt-2.5 divide-y divide-[var(--line)]">
                        {workload.overdueItems.map((item) => (
                          <li key={item.choreId} className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                            <div className="min-w-0">
                              <p className="truncate text-[13px] font-medium text-fg">{item.choreName}</p>
                              <p className="text-[11px] text-muted">
                                <span className={item.assigneeColorCls ? `font-medium ${item.assigneeColorCls}` : ""}>
                                  {item.assigneeName}
                                </span>{" "}
                                · Jadwal {formatShortIndoDate(item.dueDateStr)}
                              </p>
                            </div>
                            <span className="rp shrink-0 rounded-full bg-bad-soft px-2 py-0.5 text-[11px] font-medium text-bad">
                              Terlambat {item.daysOverdue} hr
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}

                    {workload.unassignedTasks.length > 0 && (
                      <div className="mt-3 rounded-xl border border-line bg-surface2 px-3 py-2.5">
                        <p className="flex items-center gap-1.5 text-[11.5px] font-medium text-warn">
                          <AlertTriangle size={12} />
                          Tugas tanpa penanggung jawab aktif ({workload.unassignedTasks.length})
                        </p>
                        <ul className="mt-1 flex flex-col gap-0.5 text-[11px] text-muted">
                          {workload.unassignedTasks.map((u) => (
                            <li key={u.choreId}>
                              <strong className="font-medium text-fg">{u.choreName}</strong> — {u.reason}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>

                  {/* Completion Trend Over Time (Pure-SVG Bar Chart) */}
                  <div className="rounded-2xl border border-line bg-surface p-3.5 sm:p-4">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="flex items-center gap-1.5 text-xs font-semibold text-fg">
                        <BarChart3 size={13} className="text-accent" />
                        Tren Penyelesaian Tugas
                      </h3>
                      <span className="rp text-[11px] text-muted">
                        {hoveredTrend
                          ? `${hoveredTrend.label}: ${hoveredTrend.completed} selesai`
                          : period === "this_month"
                            ? "4 minggu terakhir"
                            : "6 bulan terakhir"}
                      </span>
                    </div>

                    {!hasAnyTrendCompleted ? (
                      <p className="py-8 text-center text-xs text-subtle">
                        Belum ada penyelesaian tugas tercatat pada rentang waktu ini.
                      </p>
                    ) : (
                      <div className="mt-3">
                        <svg
                          viewBox="0 0 300 132"
                          className="h-36 w-full overflow-visible"
                          role="img"
                          aria-label="Grafik tren penyelesaian tugas"
                        >
                          <line x1="8" y1="104" x2="292" y2="104" stroke="var(--line)" strokeWidth="1" />
                          {workload.completionTrend.map((pt, i) => {
                            const slotW = 284 / workload.completionTrend.length;
                            const barW = Math.min(32, slotW - 14);
                            const x = 8 + i * slotW + (slotW - barW) / 2;
                            const maxH = 74;
                            const h =
                              pt.completed > 0 ? Math.max(6, Math.round((pt.completed / maxTrendCompleted) * maxH)) : 3;
                            const y = 104 - h;
                            const isLatest = i === workload.completionTrend.length - 1;
                            const isHover = hoveredTrendKey === pt.key;
                            return (
                              <g
                                key={pt.key}
                                className="cursor-pointer"
                                onMouseEnter={() => setHoveredTrendKey(pt.key)}
                                onMouseLeave={() => setHoveredTrendKey(null)}
                                onClick={() => setHoveredTrendKey((cur) => (cur === pt.key ? null : pt.key))}
                              >
                                <rect
                                  x={x}
                                  y={y}
                                  width={barW}
                                  height={h}
                                  rx="5"
                                  fill={
                                    pt.completed === 0
                                      ? "var(--surface2)"
                                      : isLatest || isHover
                                        ? "#10b981"
                                        : "var(--accent)"
                                  }
                                  opacity={hoveredTrendKey && !isHover ? 0.45 : pt.completed > 0 ? 0.92 : 0.7}
                                />
                                {pt.completed > 0 && (
                                  <text
                                    x={x + barW / 2}
                                    y={y - 5}
                                    textAnchor="middle"
                                    fontSize="9.5"
                                    fill="var(--muted)"
                                  >
                                    {pt.completed}
                                  </text>
                                )}
                                <text
                                  x={x + barW / 2}
                                  y="120"
                                  textAnchor="middle"
                                  fontSize="9"
                                  fontWeight={isLatest ? "600" : "400"}
                                  fill={isLatest ? "var(--fg)" : "var(--subtle)"}
                                >
                                  {pt.label}
                                </text>
                              </g>
                            );
                          })}
                        </svg>
                      </div>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
