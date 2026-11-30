import { formatRp } from "./format";
import { type Lang, getLang, tr } from "./i18nCore";
import type { Category, Chore, ChoreMode, Member } from "./types";

const DAY_MS = 86400000;

export const SHIFT_PRESETS = [3, 7, 30] as const;
export const INTERVAL_PRESETS = [1, 2, 3, 7] as const;

const MONTHS_SHORT_ID = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const MONTHS_SHORT_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG_ID = [
  "Januari",
  "Februari",
  "Maret",
  "April",
  "Mei",
  "Juni",
  "Juli",
  "Agustus",
  "September",
  "Oktober",
  "November",
  "Desember",
];
const MONTHS_LONG_EN = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const DAYS_LONG_ID = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const DAYS_LONG_EN = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

/** Timezone-safe local "YYYY-MM-DD". */
export function getLocalDateStr(date: Date = new Date()): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** Parse "YYYY-MM-DD" into a local midnight Date safely. */
export function parseLocalDateStr(dateStr: string): Date | null {
  const parts = dateStr.split("-").map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  return new Date(parts[0], parts[1] - 1, parts[2]);
}

/** Add whole local calendar days to a "YYYY-MM-DD" string without UTC drift. */
export function addLocalDays(dateStr: string, days: number): string {
  const base = parseLocalDateStr(dateStr) ?? new Date();
  const next = new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
  return getLocalDateStr(next);
}

/** Parse "YYYY-MM-DD" strings into local midnight and return whole days elapsed (>= 0). */
export function getDaysBetween(startStr: string, endStr: string): number {
  const start = parseLocalDateStr(startStr);
  const end = parseLocalDateStr(endStr);
  if (!start || !end) return 0;
  return Math.max(0, Math.round((end.getTime() - start.getTime()) / DAY_MS));
}

export function formatShortIndoDate(dateStr: string, lang: Lang = getLang()): string {
  const d = parseLocalDateStr(dateStr);
  if (!d) return dateStr;
  const months = lang === "en" ? MONTHS_SHORT_EN : MONTHS_SHORT_ID;
  return `${d.getDate()} ${months[d.getMonth()]}`;
}

/** Relative local calendar date for Sejarah: "Hari ini"/"Today", "1–7 hari lalu"/"N days ago", or "20 Nov". */
export function formatSejarahDate(
  timestampOrIso: string | number,
  now: Date = new Date(),
  lang: Lang = getLang(),
): string {
  const d = new Date(timestampOrIso);
  if (!Number.isFinite(d.getTime())) return "";
  const entryDateStr = getLocalDateStr(d);
  const todayStr = getLocalDateStr(now);
  const diffDays = getDaysBetween(entryDateStr, todayStr);
  if (diffDays === 0) return tr(lang, "Hari ini", "Today");
  if (diffDays >= 1 && diffDays <= 7) {
    return tr(lang, `${diffDays} hari lalu`, diffDays === 1 ? "1 day ago" : `${diffDays} days ago`);
  }
  const short = formatShortIndoDate(entryDateStr, lang);
  return d.getFullYear() === now.getFullYear() ? short : `${short} ${d.getFullYear()}`;
}

export function formatLongIndoDate(dateStr: string, lang: Lang = getLang()): string {
  const d = parseLocalDateStr(dateStr);
  if (!d) return dateStr;
  const days = lang === "en" ? DAYS_LONG_EN : DAYS_LONG_ID;
  const months = lang === "en" ? MONTHS_LONG_EN : MONTHS_LONG_ID;
  return `${days[d.getDay()]}, ${d.getDate()} ${months[d.getMonth()]} ${d.getFullYear()}`;
}

export function formatMonthYearIndo(year: number, monthIndex: number, lang: Lang = getLang()): string {
  const months = lang === "en" ? MONTHS_LONG_EN : MONTHS_LONG_ID;
  return `${months[monthIndex] ?? ""} ${year}`;
}

/** 7-column Monday-first calendar grid dates ("YYYY-MM-DD") covering the entire given month. */
export function getMonthGridDates(year: number, monthIndex: number): string[] {
  const firstOfMonth = new Date(year, monthIndex, 1);
  const lastOfMonth = new Date(year, monthIndex + 1, 0);
  const leading = (firstOfMonth.getDay() + 6) % 7; // Mon=0 .. Sun=6
  const totalCells = Math.ceil((leading + lastOfMonth.getDate()) / 7) * 7;
  const startDate = new Date(year, monthIndex, 1 - leading);
  const dates: string[] = [];
  for (let i = 0; i < totalCells; i++) {
    dates.push(getLocalDateStr(new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate() + i)));
  }
  return dates;
}

export function clampDays(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 1) return fallback;
  return Math.max(1, Math.min(365, Math.floor(value)));
}

/** Whether a member currently has Sedang Pergi / away enabled. */
export function isMemberAway(member: { away?: boolean; is_away?: boolean } | null | undefined): boolean {
  return Boolean(member?.away || member?.is_away);
}

/** Active room members (excluding away); falls back to all members if everyone is away. */
export function getActiveMembers<T extends { id: string; away?: boolean; is_away?: boolean }>(members: T[]): T[] {
  const active = members.filter((m) => !isMemberAway(m));
  return active.length > 0 ? active : [...members];
}

function rotateIds(ids: string[], shift: number): string[] {
  if (ids.length === 0) return [];
  const offset = ((shift % ids.length) + ids.length) % ids.length;
  return [...ids.slice(offset), ...ids.slice(0, offset)];
}

/** Deterministic round-robin rotationOrder for task `taskIndex`: active pool first, away members appended. */
export function buildRoundRobinRotationOrder(
  activeIds: string[],
  allIds: string[],
  taskIndex: number,
): string[] {
  const dedupActive = Array.from(new Set(activeIds));
  const dedupAll = Array.from(new Set(allIds));
  const pool = dedupActive.length > 0 ? dedupActive : dedupAll;
  const order = rotateIds(pool, taskIndex);
  for (const id of dedupAll) {
    if (!order.includes(id)) order.push(id);
  }
  return order;
}

/** Re-assigns a batch of chores deterministically round-robin across active room members. */
export function distributeChoresRoundRobin(chores: Chore[], members: Member[]): Chore[] {
  const allIds = members.map((m) => m.id);
  const activeIds = getActiveMembers(members).map((m) => m.id);
  return chores.map((c, idx) => {
    const rotationOrder = buildRoundRobinRotationOrder(activeIds, allIds, idx);
    return {
      ...c,
      rotationOrder,
      currentAssigneeId: rotationOrder[0] ?? "",
    };
  });
}

/** Picks the next balanced round-robin turn assignment when adding a single chore manually. */
export function buildNextChoreTurnAssignment(
  existingChores: Chore[],
  members: Member[],
  now: Date = new Date(),
): { rotationOrder: string[]; currentAssigneeId: string } {
  const allIds = members.map((m) => m.id);
  const activeIds = getActiveMembers(members).map((m) => m.id);
  if (activeIds.length === 0) {
    return { rotationOrder: allIds, currentAssigneeId: allIds[0] ?? "" };
  }

  const counts = new Map<string, number>(activeIds.map((id) => [id, 0]));
  for (const c of existingChores) {
    const effId = getEffectiveAssignee(c, members, now);
    if (effId && counts.has(effId)) {
      counts.set(effId, (counts.get(effId) ?? 0) + 1);
    }
  }

  let minCount = Infinity;
  for (const id of activeIds) {
    const count = counts.get(id) ?? 0;
    if (count < minCount) minCount = count;
  }

  const startOffset = existingChores.length % activeIds.length;
  const rotatedPool = rotateIds(activeIds, startOffset);
  const chosenId = rotatedPool.find((id) => (counts.get(id) ?? 0) === minCount) ?? rotatedPool[0];
  const chosenIdx = Math.max(0, activeIds.indexOf(chosenId));
  const rotationOrder = buildRoundRobinRotationOrder(activeIds, allIds, chosenIdx);

  return {
    rotationOrder,
    currentAssigneeId: rotationOrder[0] ?? allIds[0] ?? "",
  };
}

/** Valid deduplicated rotation order containing all existing members (preserving configured order first). */
export function getValidOrder(task: Chore, members: Member[]): string[] {
  const existing = new Set(members.map((m) => m.id));
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const id of task.rotationOrder ?? []) {
    if (existing.has(id) && !seen.has(id)) {
      seen.add(id);
      valid.push(id);
    }
  }
  for (const m of members) {
    if (!seen.has(m.id)) {
      seen.add(m.id);
      valid.push(m.id);
    }
  }
  return valid;
}

function isMemberActive(id: string | null | undefined, members: Member[]): boolean {
  if (!id) return false;
  return members.some((m) => m.id === id && !isMemberAway(m));
}

function resolvePeriodMember(validOrder: string[], periodIndex: number, members: Member[]): string | null {
  if (validOrder.length === 0) return null;
  const activeOrder = validOrder.filter((id) => isMemberActive(id, members));
  const pool = activeOrder.length > 0 ? activeOrder : validOrder;
  return pool[periodIndex % pool.length] ?? null;
}

export interface ShiftInfo {
  safeDays: number;
  daysElapsed: number;
  periodIndex: number;
  daysRemaining: number;
  nextOwnerId: string | null;
}

/** Pure shift calculation for mode === "shift" (Piket Bergilir / Rotating Shift). */
export function getShiftInfo(task: Chore, members: Member[], now: Date = new Date()): ShiftInfo {
  const todayStr = getLocalDateStr(now);
  const safeDays = clampDays(task.durationDays, 7);
  const daysElapsed = getDaysBetween(task.periodStartDate || todayStr, todayStr);
  const periodIndex = Math.floor(daysElapsed / safeDays);
  const daysRemaining = safeDays - (daysElapsed % safeDays);
  const validOrder = getValidOrder(task, members);
  const nextOwnerId = resolvePeriodMember(validOrder, periodIndex + 1, members);
  return { safeDays, daysElapsed, periodIndex, daysRemaining, nextOwnerId };
}

/** Whether an interval task is currently due on todayStr. */
export function isIntervalTaskDue(task: Chore, todayStr: string = getLocalDateStr()): boolean {
  if (task.mode !== "interval") return false;
  const safeIntervalDays = clampDays(task.intervalDays, 1);
  if (!task.lastDoneAt) return true;
  return getDaysBetween(task.lastDoneAt, todayStr) >= safeIntervalDays;
}

export interface IntervalInfo {
  safeIntervalDays: number;
  isDue: boolean;
  daysSince: number;
  daysUntilDue: number;
}

/** Pure interval calculation for mode === "interval" (Tugas Rutin / Recurring Task). */
export function getIntervalInfo(task: Chore, now: Date = new Date()): IntervalInfo {
  const todayStr = getLocalDateStr(now);
  const safeIntervalDays = clampDays(task.intervalDays, 1);
  if (!task.lastDoneAt) {
    return { safeIntervalDays, isDue: true, daysSince: safeIntervalDays, daysUntilDue: 0 };
  }
  const daysSince = getDaysBetween(task.lastDoneAt, todayStr);
  const isDue = daysSince >= safeIntervalDays;
  const daysUntilDue = Math.max(0, safeIntervalDays - daysSince);
  return { safeIntervalDays, isDue, daysSince, daysUntilDue };
}

/** Resolve active assignee across all 3 modes, skipping Sedang Pergi members cleanly. */
export function getEffectiveAssignee(
  task: Chore,
  members: Member[],
  now: Date = new Date(),
): string | null {
  const validOrder = getValidOrder(task, members);
  if (validOrder.length === 0) return null;

  if (task.mode === "shift") {
    const { periodIndex } = getShiftInfo(task, members, now);
    if (
      task.periodOverride &&
      task.periodOverride.periodIndex === periodIndex &&
      isMemberActive(task.periodOverride.memberId, members)
    ) {
      return task.periodOverride.memberId;
    }
    return resolvePeriodMember(validOrder, periodIndex, members);
  }

  // mode === "interval" | "event"
  if (validOrder.includes(task.currentAssigneeId)) {
    if (isMemberActive(task.currentAssigneeId, members)) {
      return task.currentAssigneeId;
    }
    if (!validOrder.some((id) => isMemberActive(id, members))) {
      return task.currentAssigneeId;
    }
  }
  const startIdx = Math.max(0, validOrder.indexOf(task.currentAssigneeId));
  for (let offset = 1; offset <= validOrder.length; offset++) {
    const candidate = validOrder[(startIdx + offset) % validOrder.length];
    if (isMemberActive(candidate, members)) return candidate;
  }
  return validOrder[0];
}

/** Next active member after `currentId` in cyclic `validOrder`. */
export function getNextActiveInOrder(
  task: Chore,
  currentId: string | null,
  members: Member[],
): string | null {
  const validOrder = getValidOrder(task, members);
  if (validOrder.length === 0) return null;
  const startIdx = currentId ? validOrder.indexOf(currentId) : -1;
  for (let offset = 1; offset <= validOrder.length; offset++) {
    const candidate = validOrder[(startIdx + offset + validOrder.length) % validOrder.length];
    if (isMemberActive(candidate, members)) return candidate;
  }
  return validOrder[(startIdx + 1 + validOrder.length) % validOrder.length];
}

export interface SuccessionResult {
  currentId: string | null;
  upcomingIds: string[];
  awayIds: string[];
}

/** Automated succession queue across all 3 modes. */
export function getSuccessionQueue(
  task: Chore,
  members: Member[],
  now: Date = new Date(),
): SuccessionResult {
  const validOrder = getValidOrder(task, members);
  if (validOrder.length === 0) return { currentId: null, upcomingIds: [], awayIds: [] };

  const awayIds = validOrder.filter((id) => !isMemberActive(id, members));
  const currentId = getEffectiveAssignee(task, members, now);

  if (task.mode === "shift") {
    const { periodIndex } = getShiftInfo(task, members, now);
    const upcomingIds: string[] = [];
    for (let step = 1; step <= 3; step++) {
      const next = resolvePeriodMember(validOrder, periodIndex + step, members);
      if (next) upcomingIds.push(next);
    }
    return { currentId, upcomingIds, awayIds };
  }

  const upcomingIds: string[] = [];
  if (currentId) {
    const startIdx = Math.max(0, validOrder.indexOf(currentId));
    for (let offset = 1; offset < validOrder.length; offset++) {
      const candidate = validOrder[(startIdx + offset) % validOrder.length];
      if (isMemberActive(candidate, members) && candidate !== currentId) {
        upcomingIds.push(candidate);
      }
    }
  }
  return { currentId, upcomingIds, awayIds };
}

/* ---------- Pure Calendar Projections (Zero Fake Future State) ---------- */

export interface ShiftProjection {
  assigneeId: string | null;
  isHandoff: boolean;
  periodIndex: number;
  daysRemaining: number;
}

/** Pure projection of a `shift` task on any local date >= periodStartDate. */
export function projectShiftOnDate(
  task: Chore,
  members: Member[],
  targetDateStr: string,
): ShiftProjection | null {
  if (task.mode !== "shift") return null;
  const startStr = task.periodStartDate || targetDateStr;
  if (targetDateStr < startStr) return null;
  const validOrder = getValidOrder(task, members);
  if (validOrder.length === 0) return null;

  const safeDays = clampDays(task.durationDays, 7);
  const daysElapsed = getDaysBetween(startStr, targetDateStr);
  const periodIndex = Math.floor(daysElapsed / safeDays);
  const isHandoff = daysElapsed % safeDays === 0;
  const daysRemaining = safeDays - (daysElapsed % safeDays);

  const assigneeId =
    task.periodOverride &&
    task.periodOverride.periodIndex === periodIndex &&
    isMemberActive(task.periodOverride.memberId, members)
      ? task.periodOverride.memberId
      : resolvePeriodMember(validOrder, periodIndex, members);

  return { assigneeId, isHandoff, periodIndex, daysRemaining };
}

export interface IntervalProjection {
  assigneeId: string | null;
  occurrenceIndex: number;
}

/** Pure projection of an `interval` due date on any local date >= todayStr. */
export function projectIntervalOnDate(
  task: Chore,
  members: Member[],
  targetDateStr: string,
  todayStr: string = getLocalDateStr(),
): IntervalProjection | null {
  if (task.mode !== "interval") return null;
  if (targetDateStr < todayStr) return null;
  const validOrder = getValidOrder(task, members);
  if (validOrder.length === 0) return null;

  const safeInterval = clampDays(task.intervalDays, 1);
  const rawFirstDue = task.lastDoneAt ? addLocalDays(task.lastDoneAt, safeInterval) : todayStr;
  const firstDue = rawFirstDue < todayStr ? todayStr : rawFirstDue;
  if (targetDateStr < firstDue) return null;

  const diff = getDaysBetween(firstDue, targetDateStr);
  if (diff % safeInterval !== 0) return null;

  const occurrenceIndex = Math.floor(diff / safeInterval);
  const todayDate = parseLocalDateStr(todayStr) ?? new Date();
  const baseAssignee = getEffectiveAssignee(task, members, todayDate);

  const startIdx = baseAssignee ? Math.max(0, validOrder.indexOf(baseAssignee)) : 0;
  const rotatedCycle: string[] = [];
  const activeCycle: string[] = [];
  for (let offset = 0; offset < validOrder.length; offset++) {
    const id = validOrder[(startIdx + offset) % validOrder.length];
    rotatedCycle.push(id);
    if (isMemberActive(id, members)) activeCycle.push(id);
  }
  const cycle = activeCycle.length > 0 ? activeCycle : rotatedCycle;
  const assigneeId = cycle[occurrenceIndex % cycle.length] ?? baseAssignee;
  return { assigneeId, occurrenceIndex };
}

export interface ProjectedScheduleItem {
  chore: Chore;
  assigneeId: string | null;
  kind: "shift" | "interval";
  isHandoff: boolean;
}

/** Scheduled shift & interval occurrences on `targetDateStr` (>= todayStr). Never fabricates future `event` dates. */
export function getProjectedScheduleForDate(
  chores: Chore[],
  members: Member[],
  targetDateStr: string,
  todayStr: string = getLocalDateStr(),
): ProjectedScheduleItem[] {
  if (targetDateStr < todayStr) return [];
  const items: ProjectedScheduleItem[] = [];
  for (const c of chores) {
    if (c.mode === "shift") {
      const p = projectShiftOnDate(c, members, targetDateStr);
      if (p) items.push({ chore: c, assigneeId: p.assigneeId, kind: "shift", isHandoff: p.isHandoff });
    } else if (c.mode === "interval") {
      const p = projectIntervalOnDate(c, members, targetDateStr, todayStr);
      if (p) items.push({ chore: c, assigneeId: p.assigneeId, kind: "interval", isHandoff: false });
    }
  }
  return items;
}

/** Whether a calendar cell should display the blue scheduled indicator dot (shift handoff day OR interval due date). */
export function hasScheduledMarkerOnDate(
  chores: Chore[],
  members: Member[],
  targetDateStr: string,
  todayStr: string = getLocalDateStr(),
): boolean {
  if (targetDateStr < todayStr) return false;
  for (const c of chores) {
    if (c.mode === "shift") {
      const p = projectShiftOnDate(c, members, targetDateStr);
      if (p?.isHandoff) return true;
    } else if (c.mode === "interval") {
      const p = projectIntervalOnDate(c, members, targetDateStr, todayStr);
      if (p) return true;
    }
  }
  return false;
}

/** Count of scheduled/active items today for the sidebar Calendar subtitle. */
export function getTodayScheduleCount(
  chores: Chore[],
  members: Member[],
  todayStr: string = getLocalDateStr(),
): number {
  let count = 0;
  for (const c of chores) {
    if (c.mode === "shift") {
      if (projectShiftOnDate(c, members, todayStr)) count++;
    } else if (c.mode === "interval") {
      if (isIntervalTaskDue(c, todayStr)) count++;
    }
  }
  return count;
}

/* ---------- Labels & Dynamic Preview ---------- */

/** Perspective-aware turn label: "Giliran kamu"/"Your turn" vs "Giliran [Name]"/"[Name]'s turn". */
export function turnLabel(
  memberId: string | null,
  members: Member[],
  activeMemberId: string | null,
  lang: Lang = getLang(),
): string {
  if (!memberId) return tr(lang, "Belum ada penghuni", "None yet");
  const m = members.find((x) => x.id === memberId);
  if (!m) return tr(lang, "Belum ada penghuni", "None yet");
  return m.id === activeMemberId
    ? tr(lang, "Giliran kamu", "Your turn")
    : tr(lang, `Giliran ${m.name}`, `${m.name}'s turn`);
}

export function choreModeShortLabel(mode: ChoreMode, lang: Lang = getLang()): string {
  if (mode === "shift") return tr(lang, "Piket Bergilir", "Rotating Shift");
  if (mode === "interval") return tr(lang, "Tugas Rutin", "Recurring Task");
  return tr(lang, "Giliran Beli", "Purchase Turn");
}

export function choreModeLabel(task: Chore, lang: Lang = getLang()): string {
  if (task.mode === "shift") {
    const d = clampDays(task.durationDays, 7);
    return tr(lang, `Piket Bergilir · ${d} hari`, `Rotating Shift · ${d} ${d === 1 ? "day" : "days"}`);
  }
  if (task.mode === "interval") {
    const d = clampDays(task.intervalDays, 1);
    return tr(lang, `Tugas Rutin · Tiap ${d} hari`, `Recurring Task · Every ${d} ${d === 1 ? "day" : "days"}`);
  }
  return tr(lang, "Giliran Beli", "Purchase Turn");
}

/** Dynamic 1-line schedule preview for Settings task editor using actual active roommates. */
export function buildSchedulePreview(
  task: Chore,
  members: Member[],
  now: Date = new Date(),
  lang: Lang = getLang(),
): string {
  const validOrder = getValidOrder(task, members);
  const activeOrdered = validOrder
    .map((id) => members.find((m) => m.id === id))
    .filter((m): m is Member => !!m && !m.away);

  const firstId = getEffectiveAssignee(task, members, now);
  const firstMember =
    members.find((m) => m.id === firstId && !m.away) ?? activeOrdered[0] ?? null;
  const secondId = firstMember ? getNextActiveInOrder(task, firstMember.id, members) : null;
  const secondMember =
    secondId && secondId !== firstMember?.id
      ? members.find((m) => m.id === secondId && !m.away) ?? null
      : null;

  if (task.mode === "shift") {
    const days = clampDays(task.durationDays, 7);
    const dayUnit = days === 1 ? "day" : "days";
    if (!firstMember) {
      return tr(
        lang,
        `Tambahkan penghuni aktif untuk memulai piket bergilir selama ${days} hari.`,
        `Add an active roommate to start a ${days}-${dayUnit} rotating shift.`,
      );
    }
    if (!secondMember) {
      return tr(
        lang,
        `${firstMember.name} diingatkan setiap hari selama ${days} hari.`,
        `${firstMember.name} is reminded daily for ${days} ${dayUnit}.`,
      );
    }
    return tr(
      lang,
      `${firstMember.name} diingatkan setiap hari selama ${days} hari, lalu otomatis pindah ke ${secondMember.name}.`,
      `${firstMember.name} is reminded daily for ${days} ${dayUnit}, then next up ${secondMember.name}.`,
    );
  }

  if (task.mode === "interval") {
    const days = clampDays(task.intervalDays, 1);
    const dayUnit = days === 1 ? "day" : "days";
    if (!firstMember) {
      return tr(
        lang,
        `Tambahkan penghuni aktif untuk tugas rutin setiap ${days} hari sekali.`,
        `Add an active roommate for a recurring task every ${days} ${dayUnit}.`,
      );
    }
    if (!secondMember) {
      return tr(
        lang,
        `${firstMember.name} diingatkan setiap ${days} hari sekali.`,
        `${firstMember.name} is reminded every ${days} ${dayUnit}.`,
      );
    }
    return tr(
      lang,
      `${firstMember.name} diingatkan setiap ${days} hari sekali, pindah ke ${secondMember.name} saat ditandai selesai.`,
      `${firstMember.name} is reminded every ${days} ${dayUnit}, moving to ${secondMember.name} once marked done.`,
    );
  }

  if (!firstMember) {
    return tr(
      lang,
      "Tambahkan penghuni aktif untuk mulai mencatat giliran beli.",
      "Add an active roommate to start tracking purchase turns.",
    );
  }
  if (!secondMember) {
    return tr(
      lang,
      `Giliran tetap di ${firstMember.name} sampai dibeli & ditandai selesai.`,
      `Turn stays with ${firstMember.name} until purchased and marked done.`,
    );
  }
  return tr(
    lang,
    `Giliran tetap di ${firstMember.name} sampai dibeli & ditandai selesai, lalu lanjut ke ${secondMember.name}.`,
    `Turn stays with ${firstMember.name} until purchased and marked done, then next up ${secondMember.name}.`,
  );
}

export function shiftRemainingLabel(
  task: Chore,
  members: Member[],
  now: Date = new Date(),
  lang: Lang = getLang(),
): string {
  const info = getShiftInfo(task, members, now);
  const nextName = members.find((m) => m.id === info.nextOwnerId)?.name ?? "";
  if (info.daysRemaining === 1) {
    return nextName
      ? tr(lang, `hari terakhir, besok lanjut ke ${nextName}`, `last day, then next up ${nextName}`)
      : tr(lang, "hari terakhir", "last day");
  }
  return nextName
    ? tr(
        lang,
        `sisa ${info.daysRemaining} hari, lalu lanjut ke ${nextName}`,
        `${info.daysRemaining} days left, then next up ${nextName}`,
      )
    : tr(lang, `sisa ${info.daysRemaining} hari`, `${info.daysRemaining} days left`);
}

export function choreStatusLabel(
  task: Chore,
  members: Member[],
  now: Date = new Date(),
  lang: Lang = getLang(),
): string {
  if (task.mode === "shift") {
    return shiftRemainingLabel(task, members, now, lang);
  }
  if (task.mode === "interval") {
    const info = getIntervalInfo(task, now);
    return info.isDue
      ? tr(lang, "Hari ini", "Today")
      : tr(
          lang,
          `Berikutnya ${info.daysUntilDue} hari lagi`,
          `Next in ${info.daysUntilDue} ${info.daysUntilDue === 1 ? "day" : "days"}`,
        );
  }
  return tr(lang, "Giliran aktif", "Active turn");
}

export function choreCostLabel(task: Chore, lang: Lang = getLang()): string {
  const cost = task.cost ?? 0;
  return cost > 0 ? formatRp(cost) : tr(lang, "Gratis", "Free");
}

export interface StarterChore {
  name: string;
  mode: ChoreMode;
  durationDays: number;
  intervalDays: number;
  cost: number;
  category: Category;
}

export const STARTER_CHORES: Record<string, StarterChore[]> = {
  Asrama: [
    { name: "Buang Sampah", mode: "shift", durationDays: 7, intervalDays: 1, cost: 0, category: "Kebersihan" },
    { name: "Sapu & Pel Lantai", mode: "interval", durationDays: 7, intervalDays: 3, cost: 0, category: "Kebersihan" },
    { name: "Isi Galon", mode: "event", durationDays: 7, intervalDays: 1, cost: 20000, category: "Air" },
    { name: "Token Listrik", mode: "event", durationDays: 7, intervalDays: 1, cost: 100000, category: "Listrik" },
  ],
  Kost: [
    { name: "Buang Sampah", mode: "shift", durationDays: 7, intervalDays: 1, cost: 0, category: "Kebersihan" },
    { name: "Bersihkan Kamar Mandi", mode: "interval", durationDays: 7, intervalDays: 7, cost: 0, category: "Kebersihan" },
    { name: "Isi Galon", mode: "event", durationDays: 7, intervalDays: 1, cost: 20000, category: "Air" },
    { name: "Token Listrik", mode: "event", durationDays: 7, intervalDays: 1, cost: 100000, category: "Listrik" },
  ],
  Kontrakan: [
    { name: "Buang Sampah", mode: "shift", durationDays: 7, intervalDays: 1, cost: 0, category: "Kebersihan" },
    { name: "Sapu & Pel Lantai", mode: "interval", durationDays: 7, intervalDays: 3, cost: 0, category: "Kebersihan" },
    { name: "Bersihkan Kamar Mandi", mode: "interval", durationDays: 7, intervalDays: 7, cost: 0, category: "Kebersihan" },
    { name: "Isi Galon", mode: "event", durationDays: 7, intervalDays: 1, cost: 20000, category: "Air" },
    { name: "Token Listrik", mode: "event", durationDays: 7, intervalDays: 1, cost: 100000, category: "Listrik" },
  ],
  Apartemen: [
    { name: "Buang Sampah", mode: "shift", durationDays: 7, intervalDays: 1, cost: 0, category: "Kebersihan" },
    { name: "Bersihkan Dapur", mode: "interval", durationDays: 7, intervalDays: 2, cost: 0, category: "Kebersihan" },
    { name: "Vakum Ruang Tengah", mode: "interval", durationDays: 7, intervalDays: 7, cost: 0, category: "Kebersihan" },
    { name: "Isi Galon", mode: "event", durationDays: 7, intervalDays: 1, cost: 20000, category: "Air" },
  ],
};
