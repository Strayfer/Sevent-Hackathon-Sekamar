import { budgetSnapshot } from "./budget";
import { formatRp, uid } from "./format";
import { type Lang, getLang, tr } from "./i18nCore";
import { buildPatunganShares } from "./patungan";
import {
  clampDays,
  getEffectiveAssignee,
  getIntervalInfo,
  getLocalDateStr,
  getNextActiveInOrder,
  getShiftInfo,
  isIntervalTaskDue,
  shiftRemainingLabel,
} from "./rotation";
import type { AppState, Category, ChatCard, ChatMessage, Chore, Member, ProofMeta } from "./types";

export function pushMsg(
  s: AppState,
  senderType: ChatMessage["senderType"],
  content: string,
  opts?: {
    senderMemberId?: string;
    senderName?: string;
    proofImage?: string;
    ocrSummary?: string;
    card?: ChatCard;
  },
): AppState {
  const m: ChatMessage = {
    id: uid(),
    senderType,
    senderMemberId: opts?.senderMemberId,
    senderName: opts?.senderName,
    content,
    proofImageUrl: opts?.proofImage,
    ocrSummary: opts?.ocrSummary,
    card: opts?.card,
    createdAt: new Date().toISOString(),
  };
  return { ...s, chatMessages: [...s.chatMessages, m] };
}

function nameOf(s: AppState, id: string | null | undefined, lang: Lang = getLang()): string {
  return s.members.find((m) => m.id === id)?.name ?? tr(lang, "Penghuni", "Roommate");
}

function timeGreeting(now: Date, lang: Lang = getLang()): string {
  const h = now.getHours();
  if (lang === "en") {
    if (h >= 4 && h < 12) return "Good morning";
    if (h >= 12 && h < 17) return "Good afternoon";
    return "Good evening";
  }
  if (h >= 4 && h < 11) return "Selamat pagi";
  if (h >= 11 && h < 15) return "Selamat siang";
  if (h >= 15 && h < 18) return "Selamat sore";
  return "Selamat malam";
}

export interface RoommateTaskTurn {
  chore: Chore;
  statusText: string;
  waDueStatus: string;
  isIntervalDue: boolean;
}

export interface RoommateTurnGroup {
  member: Member;
  tasks: RoommateTaskTurn[];
}

export interface SitrepSummaryItem {
  chore: Chore;
  detailText: string | null;
  detailTone: "muted" | "warn" | "accent";
}

export interface SitrepData {
  greetingPrefix: string;
  viewerMember: Member | null;
  summaryItems: SitrepSummaryItem[];
  emptyStatusLine: string | null;
  greetingText: string;
  myTasks: Chore[];
  roommateTurns: RoommateTurnGroup[];
}

/**
 * Live, state-derived Sitrep personalized to the current viewer.
 * Compact two-line opening salvo (L1 greeting + member name; L2 <= 20 words, max 2 urgent tasks)
 * paired with full task rows (Zone 1) and roommates' turns (Zone 2).
 */
export function buildLiveSitrep(
  s: AppState,
  activeMemberId: string | null,
  now: Date = new Date(),
  lang: Lang = getLang(),
): SitrepData {
  const greet = timeGreeting(now, lang);
  const me = s.members.find((m) => m.id === activeMemberId) ?? s.members[0] ?? null;

  if (!me) {
    const emptyLine = tr(
      lang,
      "Tambahkan penghuni di **Pengaturan Kamar** untuk mulai.",
      "Add roommates in **Room Settings** to get started.",
    );
    return {
      greetingPrefix: greet,
      viewerMember: null,
      summaryItems: [],
      emptyStatusLine: emptyLine,
      greetingText: `${greet}.\n${emptyLine}`,
      myTasks: [],
      roommateTurns: [],
    };
  }

  const todayStr = getLocalDateStr(now);

  if (s.chores.length === 0) {
    const emptyLine = tr(
      lang,
      "Belum ada tugas diatur — tambahkan di **Pengaturan Kamar**.",
      "No tasks configured yet — add them in **Room Settings**.",
    );
    return {
      greetingPrefix: greet,
      viewerMember: me,
      summaryItems: [],
      emptyStatusLine: emptyLine,
      greetingText: `${greet}, **${me.name}**.\n${emptyLine}`,
      myTasks: [],
      roommateTurns: [],
    };
  }

  const myShifts: Chore[] = [];
  const myDueIntervals: Chore[] = [];
  const myUpcomingIntervals: Chore[] = [];
  const myEvents: Chore[] = [];
  const otherTasksByMemberId = new Map<string, RoommateTaskTurn[]>();

  for (const c of s.chores) {
    const eff = getEffectiveAssignee(c, s.members, now);
    if (!eff) continue;
    if (eff === me.id) {
      if (c.mode === "shift") {
        myShifts.push(c);
      } else if (c.mode === "interval") {
        if (isIntervalTaskDue(c, todayStr)) myDueIntervals.push(c);
        else myUpcomingIntervals.push(c);
      } else {
        myEvents.push(c);
      }
      continue;
    }

    // Effective today's assignments for OTHER roommates (Zone 2)
    if (c.mode === "shift") {
      const info = getShiftInfo(c, s.members, now);
      const statusText =
        info.daysRemaining === 1
          ? tr(lang, "sisa 1 hari", "1 day left")
          : tr(lang, `sisa ${info.daysRemaining} hari`, `${info.daysRemaining} days left`);
      const waDueStatus = info.daysRemaining === 1 ? "hari terakhir" : `sisa ${info.daysRemaining} hari`;
      const list = otherTasksByMemberId.get(eff) ?? [];
      list.push({ chore: c, statusText, waDueStatus, isIntervalDue: false });
      otherTasksByMemberId.set(eff, list);
    } else if (c.mode === "interval") {
      if (!isIntervalTaskDue(c, todayStr)) continue;
      const statusText = tr(lang, "Hari ini", "Today");
      const list = otherTasksByMemberId.get(eff) ?? [];
      list.push({ chore: c, statusText, waDueStatus: "jadwal hari ini", isIntervalDue: true });
      otherTasksByMemberId.set(eff, list);
    } else {
      const statusText = tr(lang, "Hari ini", "Today");
      const list = otherTasksByMemberId.get(eff) ?? [];
      list.push({ chore: c, statusText, waDueStatus: "giliran beli aktif", isIntervalDue: false });
      otherTasksByMemberId.set(eff, list);
    }
  }

  const roommateTurns: RoommateTurnGroup[] = [];
  for (const member of s.members) {
    if (member.id === me.id) continue;
    const tasks = otherTasksByMemberId.get(member.id);
    if (tasks && tasks.length > 0) {
      roommateTurns.push({ member, tasks });
    }
  }

  const myTasks = [...myShifts, ...myDueIntervals, ...myEvents];

  // Prioritize up to 2 most urgent tasks for the compact L2 summary line
  const prioritizedCandidates: Array<{ priority: number; item: SitrepSummaryItem }> = [];

  for (const c of myDueIntervals) {
    const info = getIntervalInfo(c, now);
    const overdueDays = c.lastDoneAt ? Math.max(0, info.daysSince - info.safeIntervalDays) : 0;
    const hasCost = (c.cost ?? 0) > 0;
    const item: SitrepSummaryItem = hasCost
      ? { chore: c, detailText: formatRp(c.cost), detailTone: "accent" }
      : {
          chore: c,
          detailText:
            overdueDays > 0
              ? tr(lang, `terlambat ${overdueDays} hari`, `${overdueDays}d overdue`)
              : tr(lang, "hari ini", "today"),
          detailTone: "warn",
        };
    prioritizedCandidates.push({ priority: overdueDays > 0 ? 10 : 20, item });
  }

  for (const c of myShifts) {
    const info = getShiftInfo(c, s.members, now);
    const isLastDay = info.daysRemaining === 1;
    const detailText = isLastDay
      ? tr(lang, "sisa 1 hari", "1 day left")
      : tr(lang, `sisa ${info.daysRemaining} hari`, `${info.daysRemaining} days left`);
    prioritizedCandidates.push({
      priority: isLastDay ? 15 : 30 + Math.min(info.daysRemaining, 30),
      item: { chore: c, detailText, detailTone: "muted" },
    });
  }

  for (const c of myEvents) {
    const hasCost = (c.cost ?? 0) > 0;
    prioritizedCandidates.push({
      priority: 40,
      item: {
        chore: c,
        detailText: hasCost ? formatRp(c.cost) : null,
        detailTone: "accent",
      },
    });
  }

  prioritizedCandidates.sort((a, b) => a.priority - b.priority);
  const summaryItems = prioritizedCandidates.slice(0, 2).map((x) => x.item);

  const l1 = `${greet}, **${me.name}**.`;

  if (summaryItems.length > 0) {
    const prefix = tr(lang, "**Giliranmu** hari ini:", "**Your turns** today:");
    const parts = summaryItems.map((it) =>
      it.detailText ? `**${it.chore.name}** (${it.detailText})` : `**${it.chore.name}**`,
    );
    const l2 = `${prefix} ${parts.join(" · ")}.`;
    return {
      greetingPrefix: greet,
      viewerMember: me,
      summaryItems,
      emptyStatusLine: null,
      greetingText: `${l1}\n${l2}`,
      myTasks,
      roommateTurns,
    };
  }

  // Zero tasks due today for this viewer -> compact 1-line L2
  let emptyStatusLine = tr(lang, "Tidak ada giliran hari ini.", "No turns due today.");
  if (myUpcomingIntervals.length > 0) {
    const nearest = [...myUpcomingIntervals].sort(
      (a, b) => getIntervalInfo(a, now).daysUntilDue - getIntervalInfo(b, now).daysUntilDue,
    )[0];
    const days = getIntervalInfo(nearest, now).daysUntilDue;
    emptyStatusLine = tr(
      lang,
      `Tidak ada giliran hari ini · Berikutnya **${nearest.name}** (${days} hari lagi).`,
      `No turns due today · Next up **${nearest.name}** (in ${days} ${days === 1 ? "day" : "days"}).`,
    );
  }

  return {
    greetingPrefix: greet,
    viewerMember: me,
    summaryItems: [],
    emptyStatusLine,
    greetingText: `${l1}\n${emptyStatusLine}`,
    myTasks,
    roommateTurns,
  };
}

/** Clears shared room chat thread cleanly (Admin-only in UI). */
export function resetChatMessages(s: AppState): AppState {
  return { ...s, chatMessages: [] };
}

function budgetAlertText(pct: number, target: number, status: "hampir" | "lewat", lang: Lang = getLang()): string {
  if (status === "lewat") {
    return tr(
      lang,
      `Catatan anggaran: pengeluaran bulan ini telah mencapai **${pct}%** (**Melebihi batas** dari **${formatRp(target)}**).`,
      `Budget alert: this month's spending reached **${pct}%** (**Over budget** of **${formatRp(target)}**).`,
    );
  }
  return tr(
    lang,
    `Catatan anggaran: budget bulan ini sudah terpakai **${pct}%** (**Hampir penuh** dari **${formatRp(target)}**).`,
    `Budget alert: this month's budget is **${pct}%** used (**Almost full** of **${formatRp(target)}**).`,
  );
}

export interface NewEntryInput {
  title: string;
  category: Category;
  amount: number;
  paidBy: string;
  activeMemberId: string | null;
  isPatungan?: boolean;
  participants?: string[];
  receipt?: ProofMeta;
  proofImage?: string;
  ocrSummary?: string;
  customReply?: string;
  lang?: Lang;
}

/** Logs a pay-on-your-own expense (or opt-in Patungan) and broadcasts a concise synced message to shared room chat. */
export function logEntry(s: AppState, input: NewEntryInput): AppState {
  const lang = input.lang ?? getLang();
  const id = uid();
  const now = Date.now();
  const before = budgetSnapshot(s.expenses, s.room.budget, now);
  const isPatungan = !!input.isPatungan && (input.participants?.length ?? 0) > 0 && input.amount > 0;
  const shares = isPatungan
    ? buildPatunganShares(input.amount, input.participants!, input.paidBy, now)
    : undefined;

  let next: AppState = {
    ...s,
    expenses: [
      ...s.expenses,
      {
        id,
        title: input.title,
        category: input.category,
        amount: input.amount,
        paidBy: input.paidBy,
        isPatungan,
        shares,
        createdAt: now,
        cancelled: false,
        receipt: input.receipt,
        proofImageUrl: input.proofImage,
        ocrSummary: input.ocrSummary,
      },
    ],
  };

  const payerName = nameOf(s, input.paidBy, lang);

  if (isPatungan && shares) {
    const shareAmt = shares[0]?.amount ?? input.amount;
    const reply =
      input.customReply ??
      tr(
        lang,
        `**${payerName}** mencatat tagihan patungan **${input.title}** sebesar **${formatRp(input.amount)}** (**${formatRp(shareAmt)}** per orang untuk ${shares.length} penghuni).`,
        `**${payerName}** logged a split bill **${input.title}** of **${formatRp(input.amount)}** (**${formatRp(shareAmt)}** each across ${shares.length} roommates).`,
      );
    next = pushMsg(next, "assistant", reply, {
      proofImage: input.proofImage,
      ocrSummary: input.ocrSummary,
      card: { type: "patungan", billId: id },
    });
  } else {
    const amtPart = input.amount > 0
      ? tr(lang, ` sebesar **${formatRp(input.amount)}**`, ` (**${formatRp(input.amount)}**)`)
      : "";
    const proofPart = input.ocrSummary
      ? `, ${input.ocrSummary.toLowerCase()}`
      : input.proofImage
        ? tr(lang, " dengan foto bukti", " with receipt photo")
        : "";
    const reply =
      input.customReply ??
      tr(
        lang,
        `**${payerName}** mencatat **${input.title}**${amtPart}${proofPart} ke dalam **Sejarah**.`,
        `**${payerName}** logged **${input.title}**${amtPart}${proofPart} to **History**.`,
      );
    next = pushMsg(next, "assistant", reply, {
      proofImage: input.proofImage,
      ocrSummary: input.ocrSummary,
      card: { type: "entry", expenseId: id },
    });
  }

  const after = budgetSnapshot(next.expenses, next.room.budget, now);
  if (next.room.budget > 0 && after.status !== "aman" && after.status !== before.status) {
    next = pushMsg(next, "assistant", budgetAlertText(after.pct, after.target, after.status, lang), {
      card: { type: "budget", ...after },
    });
  }
  return next;
}

/**
 * 1-click Undo: removes the Sejarah log entry, restores exact task state,
 * and broadcasts a synced system notice to shared room chat.
 */
export function cancelEntry(
  s: AppState,
  id: string,
  actorMemberId?: string | null,
  lang: Lang = getLang(),
): AppState {
  const target = s.expenses.find((e) => e.id === id);
  if (!target) return s;

  let chores = s.chores;
  let restoredToName: string | null = null;
  if (target.choreId) {
    chores = s.chores.map((c) => {
      if (c.id !== target.choreId) return c;
      if (target.choreAction === "interval_done") {
        const prevId = target.previousAssigneeId ?? c.currentAssigneeId;
        restoredToName = nameOf(s, prevId, lang);
        return {
          ...c,
          currentAssigneeId: prevId,
          lastDoneAt: target.previousLastDoneAt,
        };
      }
      if (target.choreAction === "event_done") {
        const prevId = target.previousAssigneeId ?? c.currentAssigneeId;
        restoredToName = nameOf(s, prevId, lang);
        return {
          ...c,
          currentAssigneeId: prevId,
        };
      }
      return c;
    });
  }

  let next: AppState = {
    ...s,
    chores,
    expenses: s.expenses.filter((e) => e.id !== id),
  };

  const actorIsAdmin = !!actorMemberId && actorMemberId === s.adminMemberId;
  const ownerName = nameOf(s, target.paidBy, lang);
  const actorLabel = actorIsAdmin ? "Admin" : actorMemberId ? nameOf(s, actorMemberId, lang) : "Admin";
  const turnNote = restoredToName
    ? tr(lang, ` Giliran dikembalikan ke ${restoredToName}.`, ` Turn restored to ${restoredToName}.`)
    : "";
  const notice = tr(
    lang,
    `${actorLabel} membatalkan catatan '${target.title}' oleh ${ownerName}.${turnNote}`,
    `${actorLabel} cancelled entry '${target.title}' by ${ownerName}.${turnNote}`,
  );
  next = pushMsg(next, "system", notice);

  return next;
}

export function isWasteChoreName(name: string): boolean {
  return /sampah|trash|waste/i.test(name);
}

/** Returns the most recent non-cancelled paid purchase for `choreId` up to `nowMs`. */
export function getLastPurchase(
  s: AppState,
  choreId: string,
  nowMs: number = Date.now(),
): { paidBy: string; createdAt: number } | null {
  let latest: { paidBy: string; createdAt: number } | null = null;
  for (const e of s.expenses) {
    if (e.cancelled || e.amount <= 0 || e.choreId !== choreId || e.createdAt > nowMs) continue;
    if (!latest || e.createdAt > latest.createdAt) {
      latest = { paidBy: e.paidBy, createdAt: e.createdAt };
    }
  }
  return latest;
}

/**
 * Completes an `interval` or `event` task and broadcasts a synced summary to shared room chat.
 */
export function doneChore(
  s: AppState,
  choreId: string,
  activeMemberId: string | null,
  actorId?: string,
  receipt?: ProofMeta,
  nowDate: Date = new Date(),
  overrideAmount?: number,
  proofImage?: string,
  ocrSummary?: string,
  customReply?: string,
  lang: Lang = getLang(),
  wasteSegregated?: boolean,
): AppState {
  const c = s.chores.find((x) => x.id === choreId);
  if (!c) return s;

  if (c.mode === "shift") {
    return pushMsg(
      s,
      "assistant",
      tr(
        lang,
        `**${c.name}** adalah piket bergilir otomatis (${shiftRemainingLabel(c, s.members, nowDate, lang)}), sehingga tidak perlu ditandai selesai. Gunakan menu **Tukar** jika perlu bertukar periode ini.`,
        `**${c.name}** is an automatic rotating shift (${shiftRemainingLabel(c, s.members, nowDate, lang)}), so it does not need to be marked done. Use **Swap** if you need to trade this period.`,
      ),
    );
  }

  const nowMs = nowDate.getTime();
  const todayStr = getLocalDateStr(nowDate);
  const effectiveId = getEffectiveAssignee(c, s.members, nowDate);
  const payerId = actorId ?? effectiveId ?? activeMemberId ?? s.members[0]?.id ?? "";
  const cost =
    typeof overrideAmount === "number" && Number.isFinite(overrideAmount)
      ? Math.max(0, Math.round(overrideAmount))
      : (c.cost ?? 0);
  const activeMembers = s.members.filter((m) => !m.away).map((m) => m.id);
  if (payerId && !activeMembers.includes(payerId)) activeMembers.push(payerId);

  const isPatungan = !!c.isPatungan && cost > 0 && activeMembers.length > 0;
  const shares = isPatungan ? buildPatunganShares(cost, activeMembers, payerId, nowMs) : undefined;
  const expenseId = uid();
  const before = budgetSnapshot(s.expenses, s.room.budget, nowMs);
  const payerName = nameOf(s, payerId, lang);
  const nextId = getNextActiveInOrder(c, effectiveId, s.members) ?? c.currentAssigneeId;
  const nextName = nameOf(s, nextId, lang);

  const proofTag = ocrSummary
    ? `, ${ocrSummary.toLowerCase()}`
    : proofImage
      ? tr(lang, ", bukti terlampir", ", proof attached")
      : "";
  const costDetail = cost > 0 ? ` (**${formatRp(cost)}**${proofTag})` : "";
  const segregated = Boolean(wasteSegregated) && isWasteChoreName(c.name) ? true : undefined;

  if (c.mode === "interval") {
    const safeIntervalDays = clampDays(c.intervalDays, 1);
    const updatedChore: Chore = {
      ...c,
      currentAssigneeId: nextId,
      lastDoneAt: todayStr,
    };
    let next: AppState = {
      ...s,
      chores: s.chores.map((x) => (x.id === choreId ? updatedChore : x)),
      expenses: [
        ...s.expenses,
        {
          id: expenseId,
          title: c.name,
          category: c.category ?? "Lainnya",
          amount: cost,
          paidBy: payerId,
          isPatungan,
          shares,
          choreId: c.id,
          choreAction: "interval_done",
          previousAssigneeId: c.currentAssigneeId,
          previousLastDoneAt: c.lastDoneAt,
          createdAt: nowMs,
          cancelled: false,
          receipt,
          proofImageUrl: proofImage,
          ocrSummary,
          ...(segregated ? { wasteSegregated: true } : {}),
        },
      ],
    };

    const reply =
      customReply ??
      tr(
        lang,
        `**${payerName}** baru saja menyelesaikan **${c.name}**${costDetail}. Giliran berikutnya (${safeIntervalDays} hari lagi) pindah ke **${nextName}**.`,
        `**${payerName}** just completed **${c.name}**${costDetail}. Next turn (in ${safeIntervalDays} ${safeIntervalDays === 1 ? "day" : "days"}) goes to **${nextName}**.`,
      );
    next = pushMsg(next, "assistant", reply, {
      proofImage,
      ocrSummary,
      card: { type: "entry", expenseId },
    });

    const after = budgetSnapshot(next.expenses, next.room.budget, nowMs);
    if (next.room.budget > 0 && after.status !== "aman" && after.status !== before.status) {
      next = pushMsg(next, "assistant", budgetAlertText(after.pct, after.target, after.status, lang), {
        card: { type: "budget", ...after },
      });
    }
    return next;
  }

  // mode === "event"
  const updatedChore: Chore = { ...c, currentAssigneeId: nextId };
  let next: AppState = {
    ...s,
    chores: s.chores.map((x) => (x.id === choreId ? updatedChore : x)),
    expenses: [
      ...s.expenses,
      {
        id: expenseId,
        title: c.name,
        category: c.category ?? "Lainnya",
        amount: cost,
        paidBy: payerId,
        isPatungan,
        shares,
        choreId: c.id,
        choreAction: "event_done",
        previousAssigneeId: c.currentAssigneeId,
        createdAt: nowMs,
        cancelled: false,
        receipt,
        proofImageUrl: proofImage,
        ocrSummary,
        ...(segregated ? { wasteSegregated: true } : {}),
      },
    ],
  };

  const reply =
    customReply ??
    (isPatungan
      ? tr(
          lang,
          `**${payerName}** menyelesaikan **${c.name}** (**${formatRp(cost)}**, masuk patungan). Giliran berikutnya pindah ke **${nextName}**.`,
          `**${payerName}** completed **${c.name}** (**${formatRp(cost)}**, split bill). Next turn goes to **${nextName}**.`,
        )
      : tr(
          lang,
          `**${payerName}** baru saja menyelesaikan **${c.name}**${costDetail}. Giliran berikutnya pindah ke **${nextName}**.`,
          `**${payerName}** just completed **${c.name}**${costDetail}. Next turn goes to **${nextName}**.`,
        ));
  next = pushMsg(next, "assistant", reply, {
    proofImage,
    ocrSummary,
    card: { type: "entry", expenseId },
  });

  const after = budgetSnapshot(next.expenses, next.room.budget, nowMs);
  if (next.room.budget > 0 && after.status !== "aman" && after.status !== before.status) {
    next = pushMsg(next, "assistant", budgetAlertText(after.pct, after.target, after.status, lang), {
      card: { type: "budget", ...after },
    });
  }
  return next;
}

/**
 * Swap turn and broadcast to shared room chat:
 * - shift: sets periodOverride for current period only without altering rotationOrder.
 * - interval / event: updates currentAssigneeId to targetMemberId (or next active member).
 */
export function swapChore(
  s: AppState,
  choreId: string,
  _activeMemberId: string | null,
  targetMemberId?: string,
  nowDate: Date = new Date(),
  customReply?: string,
  lang: Lang = getLang(),
): AppState {
  const c = s.chores.find((x) => x.id === choreId);
  if (!c) return s;

  const currentId = getEffectiveAssignee(c, s.members, nowDate);
  const nextId = targetMemberId ?? getNextActiveInOrder(c, currentId, s.members);
  if (!nextId) return s;

  const fromName = nameOf(s, currentId, lang);
  const toName = nameOf(s, nextId, lang);

  if (c.mode === "shift") {
    const { periodIndex } = getShiftInfo(c, s.members, nowDate);
    const updated: Chore = { ...c, periodOverride: { periodIndex, memberId: nextId } };
    const next = { ...s, chores: s.chores.map((x) => (x.id === choreId ? updated : x)) };
    const reply =
      customReply ??
      tr(
        lang,
        `Khusus periode ini, piket **${c.name}** ditukar dari **${fromName}** ke **${toName}**. Periode berikutnya kembali mengikuti urutan normal.`,
        `For this period only, **${c.name}** shift was swapped from **${fromName}** to **${toName}**. Next period returns to normal order.`,
      );
    return pushMsg(next, "assistant", reply);
  }

  const updated: Chore = { ...c, currentAssigneeId: nextId };
  const next = { ...s, chores: s.chores.map((x) => (x.id === choreId ? updated : x)) };
  const kindWord =
    c.mode === "event"
      ? tr(lang, "giliran beli", "purchase turn")
      : tr(lang, "tugas rutin", "recurring task");
  const reply =
    customReply ??
    tr(
      lang,
      `Giliran ${kindWord} **${c.name}** ditukar dari **${fromName}** ke **${toName}**.`,
      `The ${kindWord} **${c.name}** was swapped from **${fromName}** to **${toName}**.`,
    );
  return pushMsg(next, "assistant", reply);
}

/** Toggle away state; with `announce`, report turns that shifted because the member is away. */
export function setAway(
  s: AppState,
  memberId: string,
  away: boolean,
  announce = false,
  now: Date = new Date(),
  lang: Lang = getLang(),
): AppState {
  const members = s.members.map((m) => (m.id === memberId ? { ...m, away } : m));
  let next: AppState = { ...s, members };
  if (!announce) return next;
  const moved: string[] = [];
  for (const c of s.chores) {
    const beforeId = getEffectiveAssignee(c, s.members, now);
    const afterId = getEffectiveAssignee(c, members, now);
    if (beforeId && afterId && beforeId !== afterId) {
      moved.push(
        tr(
          lang,
          `- **${c.name}** dialihkan sementara ke **${nameOf(next, afterId, lang)}**`,
          `- **${c.name}** temporarily reassigned to **${nameOf(next, afterId, lang)}**`,
        ),
      );
    }
  }
  if (moved.length > 0) {
    next = pushMsg(
      next,
      "assistant",
      tr(
        lang,
        `Beberapa giliran dialihkan sementara:\n${moved.join("\n")}`,
        `Some turns were temporarily reassigned:\n${moved.join("\n")}`,
      ),
    );
  }
  return next;
}

/** Add a roommate and automatically append their ID to every task's rotationOrder (first member becomes Admin Kamar). */
export function addMemberToRoom(s: AppState, name: string): { state: AppState; member: Member } {
  const member: Member = { id: uid(), name: name.trim(), away: false, qris: null };
  const members = [...s.members, member];
  const adminMemberId = s.adminMemberId && s.members.some((m) => m.id === s.adminMemberId) ? s.adminMemberId : member.id;
  const chores = s.chores.map((c) => ({
    ...c,
    rotationOrder: c.rotationOrder.includes(member.id) ? c.rotationOrder : [...c.rotationOrder, member.id],
    currentAssigneeId: c.currentAssigneeId || member.id,
  }));
  return { state: { ...s, adminMemberId, members, chores }, member };
}

/** Remove a non-admin roommate and cleanly scrub their ID from every task's rotationOrder, periodOverride & assignee. */
export function removeMemberFromRoom(s: AppState, memberId: string): AppState {
  if (memberId === s.adminMemberId) return s;
  const members = s.members.filter((m) => m.id !== memberId);
  const chores = s.chores.map((c) => {
    const rotationOrder = c.rotationOrder.filter((id) => id !== memberId);
    const periodOverride = c.periodOverride?.memberId === memberId ? undefined : c.periodOverride;
    let currentAssigneeId = c.currentAssigneeId;
    if (currentAssigneeId === memberId) {
      const firstActive = rotationOrder.find((id) => members.some((m) => m.id === id && !m.away));
      currentAssigneeId = firstActive ?? rotationOrder[0] ?? members[0]?.id ?? "";
    }
    return { ...c, rotationOrder, periodOverride, currentAssigneeId };
  });
  return { ...s, members, chores };
}

/** Transfer Admin Kamar role to another existing roommate. */
export function transferAdmin(s: AppState, targetMemberId: string): AppState {
  if (!s.members.some((m) => m.id === targetMemberId)) return s;
  return {
    ...s,
    adminMemberId: targetMemberId,
    members: s.members.map((m) => {
      if (m.id === targetMemberId) return { ...m, role: "admin" };
      if (m.role === "admin") return { ...m, role: "member" };
      return m;
    }),
  };
}

/** Mark an individual roommate's share in a standalone opt-in Patungan bill as Paid (or Unpaid). */
export function setPatunganSharePaid(
  s: AppState,
  billId: string,
  memberId: string,
  paid: boolean,
  proof?: ProofMeta,
  lang: Lang = getLang(),
): AppState {
  const bill = s.expenses.find((e) => e.id === billId && e.isPatungan);
  if (!bill || !bill.shares) return s;
  const now = Date.now();
  const updated: AppState = {
    ...s,
    expenses: s.expenses.map((e) => {
      if (e.id !== billId || !e.shares) return e;
      return {
        ...e,
        shares: e.shares.map((sh) =>
          sh.memberId === memberId
            ? { ...sh, paid, paidAt: paid ? now : undefined, proof: paid ? (proof ?? sh.proof) : undefined }
            : sh,
        ),
      };
    }),
  };
  const memberName = nameOf(s, memberId, lang);
  const shareAmt = bill.shares.find((sh) => sh.memberId === memberId)?.amount ?? 0;
  const msg = paid
    ? tr(
        lang,
        `Bagian **${memberName}** untuk patungan **${bill.title}** (**${formatRp(shareAmt)}**) ditandai **Lunas**.`,
        `**${memberName}**'s share for **${bill.title}** (**${formatRp(shareAmt)}**) was marked **Paid**.`,
      )
    : tr(
        lang,
        `Status **${memberName}** pada patungan **${bill.title}** dikembalikan ke **Belum bayar**.`,
        `**${memberName}**'s status on **${bill.title}** was reverted to **Unpaid**.`,
      );
  return pushMsg(updated, "assistant", msg);
}
