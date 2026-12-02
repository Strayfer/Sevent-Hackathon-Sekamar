import { CATEGORIES, ESSENTIAL_CATEGORIES, budgetSnapshot, categoryTotals, currentMonthExpenses } from "./budget";
import { formatRp } from "./format";
import { type Lang, categoryLabel, getLang, tr } from "./i18nCore";
import { memberChartHex, memberNameColorClass } from "./memberColors";
import {
  addLocalDays,
  clampDays,
  getDaysBetween,
  getEffectiveAssignee,
  parseLocalDateStr,
} from "./rotation";
import type { AppState, Chore, Expense } from "./types";

/* ---------- WIB (Asia/Jakarta) Timezone Helpers ---------- */

const MONTHS_SHORT_ID = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const MONTHS_SHORT_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export type AnalyticsPeriod = "this_month" | "last_3_months" | "all_time";

export interface WibDateParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  dateStr: string; // YYYY-MM-DD
  monthKey: string; // YYYY-MM
}

/** Deterministic Asia/Jakarta (WIB) calendar parts regardless of host timezone. */
export function getWibDateParts(tsOrDate: number | Date): WibDateParts {
  const d = tsOrDate instanceof Date ? tsOrDate : new Date(tsOrDate);
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(d);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "01";
    const year = parseInt(get("year"), 10);
    const month = parseInt(get("month"), 10);
    const day = parseInt(get("day"), 10);
    const mm = String(month).padStart(2, "0");
    const dd = String(day).padStart(2, "0");
    return {
      year,
      month,
      day,
      dateStr: `${year}-${mm}-${dd}`,
      monthKey: `${year}-${mm}`,
    };
  } catch {
    const year = d.getFullYear();
    const month = d.getMonth() + 1;
    const day = d.getDate();
    const mm = String(month).padStart(2, "0");
    const dd = String(day).padStart(2, "0");
    return {
      year,
      month,
      day,
      dateStr: `${year}-${mm}-${dd}`,
      monthKey: `${year}-${mm}`,
    };
  }
}

function shiftMonth(year: number, month1To12: number, deltaMonths: number): { year: number; month: number } {
  const total = year * 12 + (month1To12 - 1) + deltaMonths;
  const nextYear = Math.floor(total / 12);
  const nextMonth = ((total % 12) + 12) % 12 + 1;
  return { year: nextYear, month: nextMonth };
}

function formatMonthKey(year: number, month1To12: number): string {
  return `${year}-${String(month1To12).padStart(2, "0")}`;
}

/** Largest-remainder rounding so positive values always sum to exactly 100% (or all 0 if total is 0). */
function allocatePercentages(values: number[]): number[] {
  const total = values.reduce((sum, v) => sum + (v > 0 ? v : 0), 0);
  if (total <= 0) return values.map(() => 0);

  const exact = values.map((v, idx) => {
    const raw = v > 0 ? (v / total) * 100 : 0;
    const floor = Math.floor(raw);
    return { idx, floor, rem: raw - floor, positive: v > 0 };
  });

  const remainder = 100 - exact.reduce((sum, item) => sum + item.floor, 0);
  const byRemainder = [...exact]
    .filter((item) => item.positive)
    .sort((a, b) => b.rem - a.rem || a.idx - b.idx);

  const out = exact.map((item) => item.floor);
  for (let i = 0; i < remainder && i < byRemainder.length; i++) {
    out[byRemainder[i].idx] += 1;
  }
  return out;
}

export function formatMonthShortLabel(
  year: number,
  month1To12: number,
  currentYear: number,
  lang: Lang = getLang(),
): string {
  const arr = lang === "en" ? MONTHS_SHORT_EN : MONTHS_SHORT_ID;
  const m = arr[month1To12 - 1] ?? String(month1To12);
  return year === currentYear ? m : `${m} ${String(year).slice(-2)}`;
}

function isInPeriod(ts: number, period: AnalyticsPeriod, nowWib: WibDateParts): boolean {
  if (period === "all_time") return true;
  const entryWib = getWibDateParts(ts);
  if (period === "this_month") {
    return entryWib.monthKey === nowWib.monthKey;
  }
  // last_3_months: current month + 2 previous months
  const validKeys = new Set<string>();
  for (let i = 0; i < 3; i++) {
    const shifted = shiftMonth(nowWib.year, nowWib.month, -i);
    validKeys.add(formatMonthKey(shifted.year, shifted.month));
  }
  return validKeys.has(entryWib.monthKey);
}

/* ---------- TAB A: Shared Budget Insight Helper ---------- */

/**
 * Deterministic 1–2 sentence Indonesian budget summary shared between
 * the Konsumsi (Consumption) modal (Tab A) and the chat budget_chart card.
 */
export function buildBudgetInsight(state: AppState, nowMs: number = Date.now(), lang: Lang = getLang()): string {
  const bSnap = budgetSnapshot(state.expenses, state.room.budget, nowMs);
  const paidEntries = currentMonthExpenses(state.expenses, nowMs).filter((e) => e.amount > 0);

  if (bSnap.total <= 0) {
    return tr(
      lang,
      "**Belum ada pengeluaran tercatat bulan ini.** Setelah ada tugas berbayar atau catatan pengeluaran yang selesai, grafik per kategori dan per penghuni akan terisi otomatis di sini.",
      "**No expenses recorded this month yet.** Once paid tasks or expenses are logged, the category and member breakdown will appear here automatically.",
    );
  }

  const catTotals = categoryTotals(state.expenses, nowMs);
  const topCat = CATEGORIES.map((cat) => ({ cat, amt: catTotals[cat] }))
    .filter((x) => x.amt > 0)
    .sort((a, b) => b.amt - a.amt)[0];

  const byMember = new Map<string, number>();
  for (const e of paidEntries) {
    byMember.set(e.paidBy, (byMember.get(e.paidBy) ?? 0) + e.amount);
  }
  const topMemberEntry = Array.from(byMember.entries()).sort((a, b) => b[1] - a[1])[0];
  const topMemberName = topMemberEntry
    ? (state.members.find((m) => m.id === topMemberEntry[0])?.name ?? tr(lang, "Penghuni", "Roommate"))
    : null;

  const topCatPct = topCat ? Math.round((topCat.amt / bSnap.total) * 100) : 0;
  const topCatDisplay = topCat ? categoryLabel(topCat.cat, lang) : "";
  const firstSentence = topCat
    ? tr(
        lang,
        `Pengeluaran terbesar **bulan ini** berasal dari kategori **${topCatDisplay}** (**${formatRp(topCat.amt)}**, ${topCatPct}%)${
          topMemberName && topMemberEntry
            ? `, dengan kontributor terbesar **${topMemberName}** (**${formatRp(topMemberEntry[1])}**).`
            : "."
        }`,
        `The largest spending **this month** came from **${topCatDisplay}** (**${formatRp(topCat.amt)}**, ${topCatPct}%)${
          topMemberName && topMemberEntry
            ? `, with **${topMemberName}** contributing the most (**${formatRp(topMemberEntry[1])}**).`
            : "."
        }`,
      )
    : tr(
        lang,
        `Total pengeluaran tercatat **bulan ini** sebesar **${formatRp(bSnap.total)}**.`,
        `Total recorded spending **this month** is **${formatRp(bSnap.total)}**.`,
      );

  const target = state.room.budget > 0 ? state.room.budget : 0;
  const secondSentence =
    target > 0
      ? bSnap.total > target
        ? tr(
            lang,
            `Total terpakai **${formatRp(bSnap.total)}** dari batas **${formatRp(target)}** (**lewat ${formatRp(bSnap.total - target)}**).`,
            `Total spent **${formatRp(bSnap.total)}** of **${formatRp(target)}** (**over by ${formatRp(bSnap.total - target)}**).`,
          )
        : tr(
            lang,
            `Total terpakai **${formatRp(bSnap.total)}** dari batas **${formatRp(target)}** (${bSnap.pct}%, sisa **${formatRp(target - bSnap.total)}**).`,
            `Total spent **${formatRp(bSnap.total)}** of **${formatRp(target)}** (${bSnap.pct}%, **${formatRp(target - bSnap.total)}** left).`,
          )
      : tr(
          lang,
          `Total pengeluaran tercatat **bulan ini** adalah **${formatRp(bSnap.total)}**.`,
          `Total recorded spending **this month** is **${formatRp(bSnap.total)}**.`,
        );

  return `${firstSentence} ${secondSentence}`;
}

/* ---------- TAB B: Household Purchasing Analytics (Consumption) ---------- */

export type ConsumptionCategoryId =
  | "electricity"
  | "water"
  | "lpg"
  | "groceries"
  | "cleaning"
  | "amenities"
  | "other";

export interface ConsumptionCategoryMeta {
  id: ConsumptionCategoryId;
  label: string;
  idLabel: string;
  hex: string;
}

export const CONSUMPTION_CATEGORIES: readonly ConsumptionCategoryMeta[] = [
  { id: "electricity", label: "Electricity / Token", idLabel: "Listrik / Token", hex: "#f59e0b" },
  { id: "water", label: "Drinking Water", idLabel: "Air Minum", hex: "#0ea5e9" },
  { id: "lpg", label: "LPG / Gas", idLabel: "LPG / Gas", hex: "#f97316" },
  { id: "groceries", label: "Groceries", idLabel: "Bahan Makanan", hex: "#10b981" },
  { id: "cleaning", label: "Cleaning Supplies", idLabel: "Perlengkapan Kebersihan", hex: "#14b8a6" },
  { id: "amenities", label: "Room Amenities", idLabel: "Amenitas", hex: "#6366f1" },
  { id: "other", label: "Non-Essential / Other", idLabel: "Lainnya / Non-Esensial", hex: "#64748b" },
] as const;

const CONSUMPTION_META_MAP = new Map<ConsumptionCategoryId, ConsumptionCategoryMeta>(
  CONSUMPTION_CATEGORIES.map((c) => [c.id, c]),
);

const ELECTRICITY_RE = /\b(listrik|token|pln|kwh|daya|meteran|bayar\s*listrik|isi\s*token)\b/i;
const WATER_RE = /\b(galon|air\s*minum|aqua|le\s*minerale|cleo|vit|depot\s*air|isi\s*ulang\s*air|air\s*isi|air\s*galon)\b/i;
const LPG_RE = /\b(gas|elpiji|lpg|bright\s*gas|tabung\s*gas|gas\s*3\s*kg|gas\s*12\s*kg)\b/i;
const CLEANING_RE =
  /\b(sabun\s*(?:cuci|pel|lantai|piring|kamar|mandi)?|detergen|deterjen|rinso|daia|pewangi|karbol|wipol|sunlight|mama\s*lemon|sikat|sapu|kain\s*pel|pembersih|disinfektan|pengharum|kantong\s*sampah|plastik\s*sampah|kamper|pemutih|vixal|harpic|so\s*klin)\b/i;
const GROCERIES_RE =
  /\b(beras|minyak\s*goreng|telur|gula|kopi|teh|mie|mi\s*instan|indomie|bumbu|kecap|saus|garam|sayur|buah|lauk|snack|makanan|sembako|susu|roti|bawang|cabai|ayam|ikan|tahu|tempe|belanja\s*dapur|masak|minuman)\b/i;
const AMENITIES_RE =
  /\b(amenitas|fasilitas|tisu|tissue|baterai|bohlam|lampu|stopkontak|kabel|gembok|kunci|hanger|gantungan|ember|gayung|keset|sprei|bantal|perlengkapan\s*rumah|alat\s*rumah|wifi|internet|indihome|biznet|iuran|dispenser|kipas|setrika|sewa)\b/i;

/**
 * Deterministic purchasing classifier using category, title, OCR receipt summary, and receipt filename.
 * Strictly classifies purchases; never fabricates physical utility units (kWh/litres/kg).
 */
export function classifyPurchase(expense: Expense): ConsumptionCategoryId {
  if (expense.category === "Amenitas") return "amenities";
  const text = `${expense.title ?? ""} ${expense.ocrSummary ?? ""} ${expense.receipt?.fileName ?? ""}`.trim();

  if (LPG_RE.test(text)) return "lpg";
  if (WATER_RE.test(text)) return "water";
  if (ELECTRICITY_RE.test(text)) return "electricity";
  if (CLEANING_RE.test(text)) return "cleaning";
  if (AMENITIES_RE.test(text)) return "amenities";
  if (GROCERIES_RE.test(text)) return "groceries";

  // Fallback to existing structured room Expense.category when text has no specific keyword
  if (expense.category === "Air") return "water";
  if (expense.category === "Listrik") return "electricity";
  if (expense.category === "Pangan") return "groceries";
  if (expense.category === "Kebersihan") return "cleaning";

  return "other";
}

export interface ConsumptionCategoryStat extends ConsumptionCategoryMeta {
  spend: number;
  count: number;
  spendPct: number;
  countPct: number;
  currentMonthSpend: number;
  prevMonthSpend: number;
  deltaSpend: number | null; // null if previous month had no spend in this category
  deltaPct: number | null;
}

export interface MonthlyPurchasePoint {
  monthKey: string;
  label: string;
  spend: number;
  count: number;
}

export interface PreviousMonthComparison {
  hasComparison: boolean;
  currentMonthLabel: string;
  prevMonthLabel: string;
  currentMonthSpend: number;
  prevMonthSpend: number;
  currentMonthCount: number;
  prevMonthCount: number;
  deltaSpend: number;
  deltaPct: number | null;
}

export const PROJECTION_MIN_DAY_OF_MONTH = 7;

export interface ConsumptionProjection {
  projectedSpend: number | null;
  daysElapsed: number;
  daysInMonth: number;
  ready: boolean;
}

export interface ResourceEventStat {
  id: ConsumptionCategoryId;
  label: string;
  idLabel: string;
  count: number;
  currentMonthCount: number;
  prevMonthCount: number;
  deltaCount: number | null;
  deltaPct: number | null;
  hex: string;
}

export interface DuplicatePurchaseFlag {
  choreId?: string;
  choreName: string;
  count: number;
  totalSpend: number;
}

export interface NonEssentialMetrics {
  nonEssentialSpend: number;
  nonEssentialCount: number;
  essentialSpend: number;
  totalSpend: number;
  shareOfSpendPct: number;
  shareOfBudgetPct: number | null;
  status: "hemat" | "boros";
}

export interface UtilityAmenityStat {
  category: "Amenitas" | "Air" | "Listrik";
  label: string;
  count: number;
  totalSpend: number;
  hex: string;
}

export interface ResponsibilityReport {
  roomName: string;
  monthLabel: string;
  monthKey: string;
  budgetTarget: number;
  budgetEnabled: boolean;
  totalSpend: number;
  purchaseCount: number;
  topCategory: {
    id: ConsumptionCategoryId;
    label: string;
    idLabel: string;
    spend: number;
    spendPct: number;
    count: number;
  } | null;
  MoM: PreviousMonthComparison;
  resourceEvents: ResourceEventStat[];
  nonEssential: NonEssentialMetrics;
  utilityAmenityUsage: UtilityAmenityStat[];
  duplicateFlags: DuplicatePurchaseFlag[];
  projection: ConsumptionProjection;
}

export interface ConsumptionAnalytics {
  period: AnalyticsPeriod;
  totalSpend: number;
  purchaseCount: number;
  averagePurchase: number;
  verifiedReceiptCount: number;
  categories: ConsumptionCategoryStat[];
  activeCategories: ConsumptionCategoryStat[];
  monthlyTrend: MonthlyPurchasePoint[];
  previousMonthComparison: PreviousMonthComparison;
  projection: ConsumptionProjection;
  perMemberCounts: Record<string, number>;
  resourceEvents: ResourceEventStat[];
  duplicatePurchases: DuplicatePurchaseFlag[];
  nonEssential: NonEssentialMetrics;
  utilityAmenityUsage: UtilityAmenityStat[];
  insights: string[];
}

export function computeConsumptionAnalytics(
  state: AppState,
  nowMs: number = Date.now(),
  period: AnalyticsPeriod = "this_month",
  lang: Lang = getLang(),
): ConsumptionAnalytics {
  const nowWib = getWibDateParts(nowMs);
  const prevShifted = shiftMonth(nowWib.year, nowWib.month, -1);
  const prevMonthKey = formatMonthKey(prevShifted.year, prevShifted.month);

  // All valid non-cancelled paid purchase records for this room only
  const allPurchases = state.expenses.filter((e) => !e.cancelled && e.amount > 0);
  const periodPurchases = allPurchases.filter((e) => isInPeriod(e.createdAt, period, nowWib));

  const totalSpend = periodPurchases.reduce((sum, e) => sum + e.amount, 0);
  const purchaseCount = periodPurchases.length;
  const averagePurchase = purchaseCount > 0 ? Math.round(totalSpend / purchaseCount) : 0;
  const verifiedReceiptCount = periodPurchases.filter(
    (e) => Boolean(e.proofImageUrl || e.proofImage || e.receipt),
  ).length;

  // Per-category aggregation for selected period + current/previous WIB months
  const spendByCat = new Map<ConsumptionCategoryId, number>();
  const countByCat = new Map<ConsumptionCategoryId, number>();
  const curMonthByCat = new Map<ConsumptionCategoryId, number>();
  const prevMonthByCat = new Map<ConsumptionCategoryId, number>();
  const curMonthCountByCat = new Map<ConsumptionCategoryId, number>();
  const prevMonthCountByCat = new Map<ConsumptionCategoryId, number>();

  for (const cat of CONSUMPTION_CATEGORIES) {
    spendByCat.set(cat.id, 0);
    countByCat.set(cat.id, 0);
    curMonthByCat.set(cat.id, 0);
    prevMonthByCat.set(cat.id, 0);
    curMonthCountByCat.set(cat.id, 0);
    prevMonthCountByCat.set(cat.id, 0);
  }

  const perMemberCounts: Record<string, number> = {};
  for (const m of state.members) perMemberCounts[m.id] = 0;

  for (const e of periodPurchases) {
    const cat = classifyPurchase(e);
    spendByCat.set(cat, (spendByCat.get(cat) ?? 0) + e.amount);
    countByCat.set(cat, (countByCat.get(cat) ?? 0) + 1);
    perMemberCounts[e.paidBy] = (perMemberCounts[e.paidBy] ?? 0) + 1;
  }

  let currentMonthSpend = 0;
  let currentMonthCount = 0;
  let prevMonthSpend = 0;
  let prevMonthCount = 0;

  for (const e of allPurchases) {
    const mk = getWibDateParts(e.createdAt).monthKey;
    const cat = classifyPurchase(e);
    if (mk === nowWib.monthKey) {
      currentMonthSpend += e.amount;
      currentMonthCount += 1;
      curMonthByCat.set(cat, (curMonthByCat.get(cat) ?? 0) + e.amount);
      curMonthCountByCat.set(cat, (curMonthCountByCat.get(cat) ?? 0) + 1);
    } else if (mk === prevMonthKey) {
      prevMonthSpend += e.amount;
      prevMonthCount += 1;
      prevMonthByCat.set(cat, (prevMonthByCat.get(cat) ?? 0) + e.amount);
      prevMonthCountByCat.set(cat, (prevMonthCountByCat.get(cat) ?? 0) + 1);
    }
  }

  const spendValues = CONSUMPTION_CATEGORIES.map((meta) => spendByCat.get(meta.id) ?? 0);
  const countValues = CONSUMPTION_CATEGORIES.map((meta) => countByCat.get(meta.id) ?? 0);
  const spendPcts = allocatePercentages(spendValues);
  const countPcts = allocatePercentages(countValues);

  const categories: ConsumptionCategoryStat[] = CONSUMPTION_CATEGORIES.map((meta, idx) => {
    const spend = spendValues[idx];
    const count = countValues[idx];
    const curM = curMonthByCat.get(meta.id) ?? 0;
    const prevM = prevMonthByCat.get(meta.id) ?? 0;
    const hasCatPrev = prevM > 0;
    return {
      ...meta,
      spend,
      count,
      spendPct: spendPcts[idx],
      countPct: countPcts[idx],
      currentMonthSpend: curM,
      prevMonthSpend: prevM,
      deltaSpend: hasCatPrev ? curM - prevM : null,
      deltaPct: hasCatPrev ? Math.round(((curM - prevM) / prevM) * 100) : null,
    };
  }).sort((a, b) => b.spend - a.spend || b.count - a.count);

  const activeCategories = categories.filter((c) => c.spend > 0 || c.count > 0);

  // 6-month chronological WIB purchasing trend
  const monthlyTrend: MonthlyPurchasePoint[] = [];
  for (let offset = -5; offset <= 0; offset++) {
    const { year, month } = shiftMonth(nowWib.year, nowWib.month, offset);
    const key = formatMonthKey(year, month);
    const matching = allPurchases.filter((e) => getWibDateParts(e.createdAt).monthKey === key);
    monthlyTrend.push({
      monthKey: key,
      label: formatMonthShortLabel(year, month, nowWib.year, lang),
      spend: matching.reduce((sum, e) => sum + e.amount, 0),
      count: matching.length,
    });
  }

  const hasComparison = prevMonthCount > 0;
  const previousMonthComparison: PreviousMonthComparison = {
    hasComparison,
    currentMonthLabel: formatMonthShortLabel(nowWib.year, nowWib.month, nowWib.year, lang),
    prevMonthLabel: formatMonthShortLabel(prevShifted.year, prevShifted.month, nowWib.year, lang),
    currentMonthSpend,
    prevMonthSpend,
    currentMonthCount,
    prevMonthCount,
    deltaSpend: currentMonthSpend - prevMonthSpend,
    deltaPct: hasComparison && prevMonthSpend > 0 ? Math.round(((currentMonthSpend - prevMonthSpend) / prevMonthSpend) * 100) : null,
  };

  const daysElapsed = Math.max(1, nowWib.day);
  const daysInMonth = new Date(nowWib.year, nowWib.month, 0).getDate();
  const ready = daysElapsed >= PROJECTION_MIN_DAY_OF_MONTH;
  const projection: ConsumptionProjection = {
    projectedSpend: ready ? Math.round((currentMonthSpend / daysElapsed) * daysInMonth) : null,
    daysElapsed,
    daysInMonth,
    ready,
  };

  const resourceEvents: ResourceEventStat[] = CONSUMPTION_CATEGORIES.map((meta, idx) => {
    const count = countValues[idx];
    const currentMonthCount = curMonthCountByCat.get(meta.id) ?? 0;
    const prevMCount = prevMonthCountByCat.get(meta.id) ?? 0;
    const deltaCount = prevMCount > 0 ? currentMonthCount - prevMCount : null;
    const deltaPct = prevMCount > 0 ? Math.round(((currentMonthCount - prevMCount) / prevMCount) * 100) : null;
    return {
      id: meta.id,
      label: meta.label,
      idLabel: meta.idLabel,
      count,
      currentMonthCount,
      prevMonthCount: prevMCount,
      deltaCount,
      deltaPct,
      hex: meta.hex,
    };
  })
    .filter((r) => r.count > 0 || r.currentMonthCount > 0 || r.prevMonthCount > 0)
    .sort((a, b) => b.count - a.count || b.currentMonthCount - a.currentMonthCount);

  const choreMap = new Map(state.chores.map((c) => [c.id, c]));
  const rollingCutoff = nowMs - 7 * 86_400_000;
  const dupGroups = new Map<string, DuplicatePurchaseFlag>();
  for (const e of allPurchases) {
    if (e.createdAt > nowMs || e.createdAt < rollingCutoff || !e.choreId) continue;
    const chore = choreMap.get(e.choreId);
    const isEventChore = chore ? chore.mode === "event" : e.choreAction === "event_done";
    if (!isEventChore) continue;
    const cur = dupGroups.get(e.choreId) ?? {
      choreId: e.choreId,
      choreName: chore?.name ?? e.title,
      count: 0,
      totalSpend: 0,
    };
    cur.count += 1;
    cur.totalSpend += e.amount;
    dupGroups.set(e.choreId, cur);
  }
  const duplicatePurchases = Array.from(dupGroups.values())
    .filter((d) => d.count >= 2)
    .sort((a, b) => b.count - a.count || b.totalSpend - a.totalSpend);

  // 1) Meter Penggunaan Non-Esensial (Lainnya / non-esensial vs kebutuhan esensial kamar)
  let nonEssentialSpend = 0;
  let nonEssentialCount = 0;
  for (const e of periodPurchases) {
    if (!ESSENTIAL_CATEGORIES.has(e.category)) {
      nonEssentialSpend += e.amount;
      nonEssentialCount += 1;
    }
  }
  const essentialSpend = Math.max(0, totalSpend - nonEssentialSpend);
  const shareOfSpendPct = totalSpend > 0 ? Math.round((nonEssentialSpend / totalSpend) * 100) : 0;
  const shareOfBudgetPct =
    state.room.budget > 0 ? Math.round((nonEssentialSpend / state.room.budget) * 100) : null;
  const nonEssential: NonEssentialMetrics = {
    nonEssentialSpend,
    nonEssentialCount,
    essentialSpend,
    totalSpend,
    shareOfSpendPct,
    shareOfBudgetPct,
    status: shareOfSpendPct > 20 ? "boros" : "hemat",
  };

  // 2) Pemakaian Amenitas & Utilitas (Amenitas, Air, Listrik)
  const utilityMeta: Array<{ category: "Amenitas" | "Air" | "Listrik"; label: string; hex: string }> = [
    { category: "Amenitas", label: tr(lang, "Amenitas", "Amenities"), hex: "#6366f1" },
    { category: "Air", label: tr(lang, "Air", "Water"), hex: "#0ea5e9" },
    { category: "Listrik", label: tr(lang, "Listrik", "Electricity"), hex: "#f59e0b" },
  ];
  const utilityAmenityUsage: UtilityAmenityStat[] = utilityMeta.map((u) => {
    const matching = periodPurchases.filter((e) => e.category === u.category);
    return {
      category: u.category,
      label: u.label,
      count: matching.length,
      totalSpend: matching.reduce((sum, e) => sum + e.amount, 0),
      hex: u.hex,
    };
  });

  // Strictly data-backed insights (never fabricated)
  const insights: string[] = [];
  if (purchaseCount > 0 && activeCategories.length > 0) {
    const topSpend = activeCategories[0];
    const topSpendName = (lang === "en" ? topSpend.label : topSpend.idLabel).toLowerCase();
    const periodNoun =
      period === "this_month"
        ? tr(lang, "bulan ini", "this month")
        : period === "last_3_months"
          ? tr(lang, "3 bulan terakhir", "over the last 3 months")
          : tr(lang, "selama ini", "all time");
    insights.push(
      tr(
        lang,
        `Pengeluaran ${topSpendName} merupakan pengeluaran terbesar ${periodNoun} (${formatRp(topSpend.spend)}, ${topSpend.spendPct}% dari total belanja).`,
        `${topSpend.label} is the highest spend ${periodNoun} (${formatRp(topSpend.spend)}, ${topSpend.spendPct}% of total purchases).`,
      ),
    );

    const topFreq = [...activeCategories].sort((a, b) => b.count - a.count || b.spend - a.spend)[0];
    if (topFreq && topFreq.count >= 2 && (topFreq.id !== topSpend.id || activeCategories.length === 1)) {
      const topFreqName = (lang === "en" ? topFreq.label : topFreq.idLabel).toLowerCase();
      insights.push(
        tr(
          lang,
          `Pembelian ${topFreqName} paling sering tercatat (${topFreq.count} transaksi ${periodNoun}).`,
          `${topFreq.label} was purchased most frequently (${topFreq.count} purchases ${periodNoun}).`,
        ),
      );
    }

    if (hasComparison) {
      const shiftedCats = categories
        .filter((c) => c.prevMonthSpend > 0 && c.currentMonthSpend > 0 && c.deltaPct !== null && Math.abs(c.deltaPct) >= 10)
        .sort((a, b) => Math.abs(b.deltaSpend ?? 0) - Math.abs(a.deltaSpend ?? 0));

      if (shiftedCats.length > 0) {
        const biggest = shiftedCats[0];
        const dirId = (biggest.deltaSpend ?? 0) > 0 ? "meningkat" : "menurun";
        const dirEn = (biggest.deltaSpend ?? 0) > 0 ? "increased" : "decreased";
        insights.push(
          tr(
            lang,
            `Pembelian ${biggest.idLabel.toLowerCase()} ${dirId} ${Math.abs(biggest.deltaPct ?? 0)}% dibandingkan bulan sebelumnya.`,
            `${biggest.label} spending ${dirEn} by ${Math.abs(biggest.deltaPct ?? 0)}% compared to last month.`,
          ),
        );
      } else if (previousMonthComparison.deltaPct !== null) {
        if (previousMonthComparison.deltaSpend > 0) {
          insights.push(
            tr(
              lang,
              `Total belanja bulan ini meningkat ${Math.abs(previousMonthComparison.deltaPct)}% dibandingkan bulan sebelumnya (${formatRp(prevMonthSpend)}).`,
              `Total spending this month increased ${Math.abs(previousMonthComparison.deltaPct)}% compared to last month (${formatRp(prevMonthSpend)}).`,
            ),
          );
        } else if (previousMonthComparison.deltaSpend < 0) {
          insights.push(
            tr(
              lang,
              `Total belanja bulan ini menurun ${Math.abs(previousMonthComparison.deltaPct)}% dibandingkan bulan sebelumnya (${formatRp(prevMonthSpend)}).`,
              `Total spending this month decreased ${Math.abs(previousMonthComparison.deltaPct)}% compared to last month (${formatRp(prevMonthSpend)}).`,
            ),
          );
        } else {
          insights.push(
            tr(
              lang,
              "Total belanja bulan ini sama persis dengan bulan sebelumnya.",
              "Total spending this month matches last month exactly.",
            ),
          );
        }
      }
    }
  }

  if (state.room.budget > 0 && currentMonthSpend > 0 && projection.projectedSpend !== null) {
    const projPct = Math.round((projection.projectedSpend / state.room.budget) * 100);
    insights.push(
      tr(
        lang,
        `Proyeksi belanja bulan ini ${formatRp(projection.projectedSpend)} terhadap target ${formatRp(state.room.budget)} (${projPct}%).`,
        `Projected spend this month is ${formatRp(projection.projectedSpend)} against the ${formatRp(state.room.budget)} budget (${projPct}%).`,
      ),
    );
  }

  for (const dup of duplicatePurchases) {
    insights.push(
      tr(
        lang,
        `Tercatat ${dup.count}× pembelian ${dup.choreName} dalam 7 hari terakhir (${formatRp(dup.totalSpend)}).`,
        `${dup.count}× ${dup.choreName} purchases logged in the last 7 days (${formatRp(dup.totalSpend)}).`,
      ),
    );
  }

  if (nonEssential.nonEssentialCount > 0) {
    const statusWord = nonEssential.status === "boros" ? "Boros" : "Hemat";
    insights.push(
      tr(
        lang,
        `Penggunaan non-esensial tercatat ${formatRp(nonEssential.nonEssentialSpend)} (${nonEssential.shareOfSpendPct}% dari total pengeluaran · status ${statusWord}).`,
        `Non-essential spending reached ${formatRp(nonEssential.nonEssentialSpend)} (${nonEssential.shareOfSpendPct}% of total spend · ${statusWord}).`,
      ),
    );
  }

  return {
    period,
    totalSpend,
    purchaseCount,
    averagePurchase,
    verifiedReceiptCount,
    categories,
    activeCategories,
    monthlyTrend,
    previousMonthComparison,
    projection,
    perMemberCounts,
    resourceEvents,
    duplicatePurchases,
    nonEssential,
    utilityAmenityUsage,
    insights,
  };
}

export function buildResponsibilityReport(
  state: AppState,
  nowMs: number = Date.now(),
  lang: Lang = getLang(),
): ResponsibilityReport {
  const nowWib = getWibDateParts(nowMs);
  const analytics = computeConsumptionAnalytics(state, nowMs, "this_month", lang);
  const topCat = analytics.activeCategories[0] ?? null;
  return {
    roomName: state.room.name.trim() || "Sekamar",
    monthLabel: formatMonthShortLabel(nowWib.year, nowWib.month, nowWib.year, lang),
    monthKey: nowWib.monthKey,
    budgetTarget: state.room.budget,
    budgetEnabled: state.room.budgetEnabled,
    totalSpend: analytics.totalSpend,
    purchaseCount: analytics.purchaseCount,
    topCategory: topCat
      ? {
          id: topCat.id,
          label: topCat.label,
          idLabel: topCat.idLabel,
          spend: topCat.spend,
          spendPct: topCat.spendPct,
          count: topCat.count,
        }
      : null,
    MoM: analytics.previousMonthComparison,
    resourceEvents: analytics.resourceEvents,
    nonEssential: analytics.nonEssential,
    utilityAmenityUsage: analytics.utilityAmenityUsage,
    duplicateFlags: analytics.duplicatePurchases,
    projection: analytics.projection,
  };
}

export function buildResponsibilityWaText(
  report: ResponsibilityReport,
  lang: Lang = getLang(),
): string {
  const header = `*${tr(lang, "Ringkasan Utilitas & Non-Esensial", "Utilities & Non-Essential Summary")} - ${report.roomName}* (${report.monthLabel})`;
  const lines: string[] = [
    `${tr(lang, "Total belanja", "Total spend")}: ${formatRp(report.totalSpend)} (${report.purchaseCount} ${tr(lang, "transaksi", "purchases")})`,
  ];

  if (report.projection.projectedSpend === null) {
    lines.push(
      tr(
        lang,
        "Proyeksi akhir bulan: Belum cukup data (tersedia mulai tanggal 7)",
        "End-of-month projection: Not enough data yet (available from day 7)",
      ),
    );
  } else if (report.budgetTarget > 0) {
    const pct = Math.round((report.projection.projectedSpend / report.budgetTarget) * 100);
    lines.push(
      `${tr(lang, "Proyeksi akhir bulan", "End-of-month projection")}: ${formatRp(report.projection.projectedSpend)} (${pct}% ${tr(lang, "dari anggaran", "of budget")} ${formatRp(report.budgetTarget)})`,
    );
  } else {
    lines.push(
      `${tr(lang, "Proyeksi akhir bulan", "End-of-month projection")}: ${formatRp(report.projection.projectedSpend)} (${report.projection.daysElapsed}/${report.projection.daysInMonth} ${tr(lang, "hari", "days")})`,
    );
  }

  if (report.topCategory) {
    const catName = lang === "en" ? report.topCategory.label : report.topCategory.idLabel;
    lines.push(
      `${tr(lang, "Kategori terbesar", "Top category")}: ${catName} (${formatRp(report.topCategory.spend)}, ${report.topCategory.spendPct}%)`,
    );
  }

  if (report.MoM.hasComparison && report.MoM.deltaPct !== null) {
    const sign = report.MoM.deltaPct > 0 ? "+" : "";
    lines.push(
      `${tr(lang, "Perbandingan bulan lalu", "Month-over-month")}: ${sign}${report.MoM.deltaPct}% (${formatRp(report.MoM.prevMonthSpend)})`,
    );
  }

  const nonEssLabel = report.nonEssential.status === "boros" ? "Boros" : "Hemat";
  lines.push("");
  lines.push(`*${tr(lang, "Meter Penggunaan Non-Esensial", "Non-Essential Spending Meter")}*`);
  lines.push(
    `- ${tr(lang, "Pengeluaran non-esensial", "Non-essential spend")}: ${formatRp(report.nonEssential.nonEssentialSpend)} (${report.nonEssential.shareOfSpendPct}% ${tr(lang, "dari total belanja", "of total spend")} · ${nonEssLabel})`,
  );
  lines.push(
    `- ${tr(lang, "Kebutuhan esensial kamar", "Essential room needs")}: ${formatRp(report.nonEssential.essentialSpend)}`,
  );

  lines.push("");
  lines.push(`*${tr(lang, "Pemakaian Amenitas & Utilitas", "Amenities & Utilities Usage")}*`);
  for (const u of report.utilityAmenityUsage) {
    lines.push(`- ${u.label}: ${u.count}× (${formatRp(u.totalSpend)})`);
  }

  if (report.duplicateFlags.length > 0) {
    lines.push("");
    lines.push(`*${tr(lang, "Catatan Pembelian Berulang (7h)", "Repeat Purchases (7d)")}*`);
    for (const dup of report.duplicateFlags) {
      lines.push(`- ${dup.choreName}: ${dup.count}× (${formatRp(dup.totalSpend)})`);
    }
  }

  return [header, "", ...lines].join("\n");
}

export function getConsumptionCategoryMeta(id: ConsumptionCategoryId): ConsumptionCategoryMeta {
  return CONSUMPTION_META_MAP.get(id) ?? CONSUMPTION_CATEGORIES[CONSUMPTION_CATEGORIES.length - 1];
}

/* ---------- TAB C: Household Responsibility Analytics (Workload Distribution) ---------- */

export interface MemberWorkloadStat {
  memberId: string;
  memberName: string;
  away: boolean;
  hex: string;
  nameColorCls: string;
  assigned: number;
  completed: number;
  pending: number;
  overdue: number;
  completionPct: number;
  shareOfHouseholdPct: number;
}

export interface OverdueTaskItem {
  choreId: string;
  choreName: string;
  assigneeId: string | null;
  assigneeName: string;
  assigneeColorCls: string;
  daysOverdue: number;
  dueDateStr: string;
}

export interface UnassignedTaskItem {
  choreId: string;
  choreName: string;
  reason: string;
}

export interface CompletionTrendPoint {
  key: string;
  label: string;
  completed: number;
}

export interface WorkloadAnalytics {
  period: AnalyticsPeriod;
  members: MemberWorkloadStat[];
  totalAssigned: number;
  totalCompleted: number;
  totalPending: number;
  totalOverdue: number;
  householdCompletionRate: number;
  overdueItems: OverdueTaskItem[];
  unassignedTasks: UnassignedTaskItem[];
  completionTrend: CompletionTrendPoint[];
  insights: string[];
}

/**
 * Determines whether an Expense entry represents an actual completed household chore occurrence
 * (either directly linked via choreId, a free chore log with amount === 0, or matching a chore template name).
 */
function isChoreCompletionRecord(expense: Expense, chores: Chore[]): boolean {
  if (expense.cancelled) return false;
  if (expense.choreId) return true;
  if (expense.amount === 0) return true;
  const lowerTitle = expense.title.trim().toLowerCase();
  if (!lowerTitle) return false;
  return chores.some((c) => c.name.trim().toLowerCase() === lowerTitle);
}

/**
 * Deterministic overdue check for recurring interval chores in WIB:
 * - If lastDoneAt exists: dueDate = lastDoneAt + intervalDays; overdue iff dueDate < todayWibStr.
 * - If never done yet: dueDate = periodStartDate || todayWibStr; overdue iff dueDate < todayWibStr.
 */
function getOverdueDaysForChore(chore: Chore, todayWibStr: string): { isOverdue: boolean; daysOverdue: number; dueDateStr: string } {
  if (chore.mode !== "interval") {
    return { isOverdue: false, daysOverdue: 0, dueDateStr: todayWibStr };
  }
  const safeInterval = clampDays(chore.intervalDays, 1);
  const dueDateStr = chore.lastDoneAt
    ? addLocalDays(chore.lastDoneAt, safeInterval)
    : chore.periodStartDate || todayWibStr;

  if (dueDateStr < todayWibStr) {
    return {
      isOverdue: true,
      daysOverdue: Math.max(1, getDaysBetween(dueDateStr, todayWibStr)),
      dueDateStr,
    };
  }
  return { isOverdue: false, daysOverdue: 0, dueDateStr };
}

export function computeWorkloadAnalytics(
  state: AppState,
  nowMs: number = Date.now(),
  period: AnalyticsPeriod = "this_month",
  lang: Lang = getLang(),
): WorkloadAnalytics {
  const nowWib = getWibDateParts(nowMs);
  const wibTodayDate = parseLocalDateStr(nowWib.dateStr) ?? new Date(nowMs);
  const memberById = new Map(state.members.map((m) => [m.id, m]));

  // 1. Actual completed task occurrences in the selected timeframe (never double-counting task templates)
  const allCompletions = state.expenses.filter((e) => isChoreCompletionRecord(e, state.chores));
  const periodCompletions = allCompletions.filter((e) => isInPeriod(e.createdAt, period, nowWib));

  const completedByMember = new Map<string, number>();
  const pendingByMember = new Map<string, number>();
  const overdueByMember = new Map<string, number>();

  for (const m of state.members) {
    completedByMember.set(m.id, 0);
    pendingByMember.set(m.id, 0);
    overdueByMember.set(m.id, 0);
  }

  let orphanedCompletedCount = 0;
  for (const entry of periodCompletions) {
    if (memberById.has(entry.paidBy)) {
      completedByMember.set(entry.paidBy, (completedByMember.get(entry.paidBy) ?? 0) + 1);
    } else {
      orphanedCompletedCount += 1;
    }
  }

  // 2. Current active assignments (pending vs overdue) from chore templates — each template counted once for its current open turn
  const overdueItems: OverdueTaskItem[] = [];
  const unassignedTasks: UnassignedTaskItem[] = [];

  for (const chore of state.chores) {
    const resolvedId = getEffectiveAssignee(chore, state.members, wibTodayDate);
    const member = resolvedId ? memberById.get(resolvedId) : undefined;

    if (!member) {
      unassignedTasks.push({
        choreId: chore.id,
        choreName: chore.name,
        reason: tr(lang, "Belum ada penghuni yang ditugaskan", "No roommate assigned yet"),
      });
      continue;
    }

    // If every roommate in rotation is marked away, flag transparently
    if (member.away) {
      unassignedTasks.push({
        choreId: chore.id,
        choreName: chore.name,
        reason: tr(
          lang,
          `Penanggung jawab (${member.name}) sedang pergi`,
          `Assigned roommate (${member.name}) is away`,
        ),
      });
      continue;
    }

    const overdueCheck = getOverdueDaysForChore(chore, nowWib.dateStr);
    if (overdueCheck.isOverdue) {
      overdueByMember.set(member.id, (overdueByMember.get(member.id) ?? 0) + 1);
      overdueItems.push({
        choreId: chore.id,
        choreName: chore.name,
        assigneeId: member.id,
        assigneeName: member.name,
        assigneeColorCls: memberNameColorClass(state.members, member.id, ""),
        daysOverdue: overdueCheck.daysOverdue,
        dueDateStr: overdueCheck.dueDateStr,
      });
    } else {
      pendingByMember.set(member.id, (pendingByMember.get(member.id) ?? 0) + 1);
    }
  }

  overdueItems.sort((a, b) => b.daysOverdue - a.daysOverdue);

  // 3. Build per-roommate workload rows (assigned = completed + pending + overdue -> always exact & <= 100%)
  const rawMembers = state.members.map((m, idx) => {
    const completed = completedByMember.get(m.id) ?? 0;
    const pending = pendingByMember.get(m.id) ?? 0;
    const overdue = overdueByMember.get(m.id) ?? 0;
    const assigned = completed + pending + overdue;
    return {
      memberId: m.id,
      memberName: m.name,
      away: m.away,
      hex: memberChartHex(m, idx, state.members),
      nameColorCls: memberNameColorClass(state.members, m.id, ""),
      assigned,
      completed,
      pending,
      overdue,
      completionPct: assigned > 0 ? Math.round((completed / assigned) * 100) : 0,
    };
  });

  const totalCompleted = rawMembers.reduce((s, m) => s + m.completed, 0) + orphanedCompletedCount;
  const totalPending = rawMembers.reduce((s, m) => s + m.pending, 0);
  const totalOverdue = rawMembers.reduce((s, m) => s + m.overdue, 0);
  const totalAssigned = rawMembers.reduce((s, m) => s + m.assigned, 0) + orphanedCompletedCount;
  const householdCompletionRate = totalAssigned > 0 ? Math.round((totalCompleted / totalAssigned) * 100) : 0;

  const sharePcts = allocatePercentages(rawMembers.map((m) => m.assigned));
  const members: MemberWorkloadStat[] = rawMembers
    .map((m, idx) => ({
      ...m,
      shareOfHouseholdPct: sharePcts[idx],
    }))
    .sort((a, b) => b.assigned - a.assigned || b.completed - a.completed);

  // 4. Task completion trends over time (WIB buckets)
  const completionTrend: CompletionTrendPoint[] = [];
  if (period === "this_month") {
    // 4 rolling 7-day WIB windows ending today
    for (let w = 3; w >= 0; w--) {
      const endDate = addLocalDays(nowWib.dateStr, -w * 7);
      const startDate = addLocalDays(endDate, -6);
      const count = allCompletions.filter((e) => {
        const dStr = getWibDateParts(e.createdAt).dateStr;
        return dStr >= startDate && dStr <= endDate;
      }).length;
      const startParsed = parseLocalDateStr(startDate);
      const endParsed = parseLocalDateStr(endDate);
      const monthsArr = lang === "en" ? MONTHS_SHORT_EN : MONTHS_SHORT_ID;
      const label =
        w === 0
          ? tr(lang, "7 hr ini", "Last 7d")
          : startParsed && endParsed
            ? `${startParsed.getDate()}-${endParsed.getDate()} ${monthsArr[endParsed.getMonth()]}`
            : tr(lang, `${w + 1} mgg lalu`, `${w + 1}w ago`);
      completionTrend.push({ key: `${startDate}_${endDate}`, label, completed: count });
    }
  } else {
    // 6-month chronological WIB trend
    for (let offset = -5; offset <= 0; offset++) {
      const { year, month } = shiftMonth(nowWib.year, nowWib.month, offset);
      const key = formatMonthKey(year, month);
      const count = allCompletions.filter((e) => getWibDateParts(e.createdAt).monthKey === key).length;
      completionTrend.push({
        key,
        label: formatMonthShortLabel(year, month, nowWib.year, lang),
        completed: count,
      });
    }
  }

  // 5. Short factual insights (strictly descriptive — zero arbitrary fairness scores)
  const insights: string[] = [];
  if (totalAssigned > 0) {
    const periodNoun =
      period === "this_month"
        ? tr(lang, "bulan ini", "this month")
        : period === "last_3_months"
          ? tr(lang, "3 bulan terakhir", "the last 3 months")
          : tr(lang, "selama ini", "all time");
    insights.push(
      tr(
        lang,
        `Sebanyak ${totalCompleted} dari ${totalAssigned} penugasan tercatat (${householdCompletionRate}%) telah diselesaikan pada ${periodNoun}.`,
        `${totalCompleted} of ${totalAssigned} recorded assignments (${householdCompletionRate}%) were completed in ${periodNoun}.`,
      ),
    );

    const activeWithLoad = members.filter((m) => m.assigned > 0);
    if (activeWithLoad.length >= 2) {
      const highest = activeWithLoad[0];
      const lowest = activeWithLoad[activeWithLoad.length - 1];
      if (highest.assigned > lowest.assigned) {
        insights.push(
          tr(
            lang,
            `${highest.memberName} memegang porsi penugasan terbesar (${highest.shareOfHouseholdPct}% · ${highest.assigned} tugas), sedangkan ${lowest.memberName} memegang ${lowest.shareOfHouseholdPct}% (${lowest.assigned} tugas).`,
            `${highest.memberName} holds the largest share (${highest.shareOfHouseholdPct}% · ${highest.assigned} tasks), while ${lowest.memberName} holds ${lowest.shareOfHouseholdPct}% (${lowest.assigned} tasks).`,
          ),
        );
      } else {
        insights.push(
          tr(
            lang,
            "Distribusi jumlah penugasan tercatat saat ini merata antar penghuni aktif.",
            "Recorded task assignments are currently evenly distributed among active roommates.",
          ),
        );
      }
    } else if (activeWithLoad.length === 1) {
      insights.push(
        tr(
          lang,
          `Seluruh ${activeWithLoad[0].assigned} penugasan tercatat saat ini berada pada ${activeWithLoad[0].memberName}.`,
          `All ${activeWithLoad[0].assigned} recorded assignments are currently on ${activeWithLoad[0].memberName}.`,
        ),
      );
    }

    if (totalOverdue > 0) {
      insights.push(
        tr(
          lang,
          `Terdapat ${totalOverdue} tugas rutin melewati jadwal yang perlu segera diselesaikan.`,
          `There ${totalOverdue === 1 ? "is" : "are"} ${totalOverdue} overdue recurring ${totalOverdue === 1 ? "task" : "tasks"} needing attention.`,
        ),
      );
    }
  }

  return {
    period,
    members,
    totalAssigned,
    totalCompleted,
    totalPending,
    totalOverdue,
    householdCompletionRate,
    overdueItems,
    unassignedTasks,
    completionTrend,
    insights,
  };
}
