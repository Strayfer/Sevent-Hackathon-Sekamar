import { budgetSnapshot } from "./budget";
import { formatRp, uid } from "./format";
import { buildPatunganShares } from "./patungan";
import {
  choreCostLabel,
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

function nameOf(s: AppState, id: string | null | undefined): string {
  return s.members.find((m) => m.id === id)?.name ?? "Penghuni";
}

function joinList(items: string[], lang: "id" | "en" = "id"): string {
  const conj = lang === "en" ? "and" : "dan";
  if (items.length === 0) return "";
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} ${conj} ${items[1]}`;
  return `${items.slice(0, -1).join(", ")}, ${conj} ${items[items.length - 1]}`;
}

function timeGreeting(now: Date, lang: "id" | "en" = "id"): string {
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

export interface SitrepData {
  greetingText: string;
  myTasks: Chore[];
  roommateTurns: RoommateTurnGroup[];
}

/**
 * Live, state-derived Sitrep personalized to the current viewer in Sekamar's clean, leaning-professional tone.
 * Splits assignments into Salvo 1 (`myTasks`) and Salvo 2 (`roommateTurns`) ephemerally per viewer.
 */
export function buildLiveSitrep(
  s: AppState,
  activeMemberId: string | null,
  now: Date = new Date(),
  lang: "id" | "en" = "id",
): SitrepData {
  const greet = timeGreeting(now, lang);
  const me = s.members.find((m) => m.id === activeMemberId) ?? s.members[0] ?? null;
  if (!me) {
    return {
      greetingText:
        lang === "en"
          ? `${greet}. Add roommates in **Room Settings** first so turns can be assigned.`
          : `${greet}. Tambahkan penghuni di **Pengaturan Kamar** terlebih dahulu agar pembagian giliran dapat dimulai.`,
      myTasks: [],
      roommateTurns: [],
    };
  }

  const todayStr = getLocalDateStr(now);
  const isAdmin = me.id === s.adminMemberId;

  // Brand-new room with zero tasks configured yet
  if (s.chores.length === 0) {
    if (lang === "en") {
      const adminHint = isAdmin
        ? " You can add tasks and rotation orders in **Room Settings**."
        : " The Room Admin can configure tasks in **Room Settings**.";
      return {
        greetingText: `${greet}, **${me.name}**. This room has **no tasks configured yet**.${adminHint}`,
        myTasks: [],
        roommateTurns: [],
      };
    }
    const adminHint = isAdmin
      ? " Kamu dapat menambahkan daftar tugas dan urutan giliran di **Pengaturan Kamar**."
      : " Admin Kamar dapat menambahkan daftar tugas di **Pengaturan Kamar**.";
    return {
      greetingText: `${greet}, **${me.name}**. Kamar ini **belum ada tugas yang diatur**.${adminHint}`,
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

    // Effective today's assignments for OTHER roommates (Salvo 2)
    if (c.mode === "shift") {
      const info = getShiftInfo(c, s.members, now);
      const statusText =
        lang === "en"
          ? info.daysRemaining === 1
            ? "last day"
            : `${info.daysRemaining} days left`
          : info.daysRemaining === 1
            ? "sisa 1 hari"
            : `sisa ${info.daysRemaining} hari`;
      const waDueStatus = info.daysRemaining === 1 ? "hari terakhir" : `sisa ${info.daysRemaining} hari`;
      const list = otherTasksByMemberId.get(eff) ?? [];
      list.push({ chore: c, statusText, waDueStatus, isIntervalDue: false });
      otherTasksByMemberId.set(eff, list);
    } else if (c.mode === "interval") {
      if (!isIntervalTaskDue(c, todayStr)) continue;
      const statusText = lang === "en" ? "Today" : "Hari ini";
      const list = otherTasksByMemberId.get(eff) ?? [];
      list.push({ chore: c, statusText, waDueStatus: "jadwal hari ini", isIntervalDue: true });
      otherTasksByMemberId.set(eff, list);
    } else {
      const statusText = lang === "en" ? "Today" : "Hari ini";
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
  const sentences: string[] = [`${greet}, **${me.name}**.`];

  if (myShifts.length > 0) {
    const shiftParts = myShifts.map((c) => {
      const info = getShiftInfo(c, s.members, now);
      const nextName = info.nextOwnerId ? nameOf(s, info.nextOwnerId) : "";
      if (lang === "en") {
        if (info.daysRemaining === 1) {
          return nextName
            ? `**${c.name}** (**last day**, next up **${nextName}**)`
            : `**${c.name}** (**last day**)`;
        }
        return nextName
          ? `**${c.name}** (**${info.daysRemaining} days left**, next up **${nextName}**)`
          : `**${c.name}** (**${info.daysRemaining} days left**)`;
      }
      if (info.daysRemaining === 1) {
        return nextName
          ? `**${c.name}** (**hari terakhir**, lanjut ke **${nextName}**)`
          : `**${c.name}** (**hari terakhir**)`;
      }
      return nextName
        ? `**${c.name}** (**sisa ${info.daysRemaining} hari**, lanjut ke **${nextName}**)`
        : `**${c.name}** (**sisa ${info.daysRemaining} hari**)`;
    });
    sentences.push(
      lang === "en"
        ? `It is your turn today for ${joinList(shiftParts, "en")}.`
        : `Hari ini giliranmu untuk ${joinList(shiftParts, "id")}.`,
    );
  }

  if (myDueIntervals.length > 0) {
    const dueParts = myDueIntervals.map((c) => {
      const info = getIntervalInfo(c, now);
      const overdueDays = c.lastDoneAt ? Math.max(0, info.daysSince - info.safeIntervalDays) : 0;
      const statusBadge =
        lang === "en"
          ? overdueDays > 0
            ? `**${overdueDays}d overdue**`
            : "**today**"
          : overdueDays > 0
            ? `**terlambat ${overdueDays} hari**`
            : "**hari ini**";
      const costStr = (c.cost ?? 0) > 0 ? `, **${choreCostLabel(c)}**` : "";
      return `**${c.name}** (${statusBadge}${costStr})`;
    });
    sentences.push(
      lang === "en"
        ? `Routine tasks due: ${joinList(dueParts, "en")}.`
        : `Tugas rutin yang perlu diselesaikan: ${joinList(dueParts, "id")}.`,
    );
  }

  if (myEvents.length > 0) {
    const eventParts = myEvents.map((c) => {
      const costStr = (c.cost ?? 0) > 0 ? ` (**${choreCostLabel(c)}**)` : "";
      return `**${c.name}**${costStr}`;
    });
    sentences.push(
      lang === "en"
        ? `Active purchase turn on you: ${joinList(eventParts, "en")}.`
        : `Giliran beli aktif di kamu: ${joinList(eventParts, "id")}.`,
    );
  }

  if (myTasks.length === 0) {
    sentences.push(
      lang === "en"
        ? "You have **no tasks due** today."
        : "Hari ini kamu **tidak memiliki tugas** yang perlu ditangani.",
    );
    if (myUpcomingIntervals.length > 0) {
      const nextList = myUpcomingIntervals.map((c) => {
        const info = getIntervalInfo(c, now);
        return lang === "en"
          ? `**${c.name}** is scheduled in **${info.daysUntilDue} days**`
          : `**${c.name}** dijadwalkan **${info.daysUntilDue} hari lagi**`;
      });
      sentences.push(`${joinList(nextList, lang)}.`);
    }
    if (s.room.budgetEnabled) {
      const b = budgetSnapshot(s.expenses, s.room.budget, now.getTime());
      if (s.room.budget > 0) {
        const rem = s.room.budget - b.total;
        if (lang === "en") {
          sentences.push(
            rem >= 0
              ? `Monthly room budget remaining: **${formatRp(rem)}**.`
              : `Monthly spending exceeded the budget by **${formatRp(Math.abs(rem))}**.`,
          );
        } else {
          sentences.push(
            rem >= 0
              ? `Budget kamar bulan ini tersisa **${formatRp(rem)}**.`
              : `Pengeluaran bulan ini melewati budget sebesar **${formatRp(Math.abs(rem))}**.`,
          );
        }
      }
    }
  }

  return { greetingText: sentences.join(" "), myTasks, roommateTurns };
}

/** Clears shared room chat thread cleanly (Admin-only in UI). */
export function resetChatMessages(s: AppState): AppState {
  return { ...s, chatMessages: [] };
}

function budgetAlertText(pct: number, target: number, status: "hampir" | "lewat"): string {
  if (status === "lewat") {
    return `Catatan anggaran: pengeluaran bulan ini telah mencapai **${pct}%** (**Melebihi batas** dari **${formatRp(target)}**).`;
  }
  return `Catatan anggaran: budget bulan ini sudah terpakai **${pct}%** (**Hampir penuh** dari **${formatRp(target)}**).`;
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
}

/** Logs a pay-on-your-own expense (or opt-in Patungan) and broadcasts a concise synced message to shared room chat. */
export function logEntry(s: AppState, input: NewEntryInput): AppState {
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

  const payerName = nameOf(s, input.paidBy);

  if (isPatungan && shares) {
    const shareAmt = shares[0]?.amount ?? input.amount;
    const reply =
      input.customReply ??
      `**${payerName}** mencatat tagihan patungan **${input.title}** sebesar **${formatRp(input.amount)}** (**${formatRp(shareAmt)}** per orang untuk ${shares.length} penghuni).`;
    next = pushMsg(next, "assistant", reply, {
      proofImage: input.proofImage,
      ocrSummary: input.ocrSummary,
      card: { type: "patungan", billId: id },
    });
  } else {
    const amtPart = input.amount > 0 ? ` sebesar **${formatRp(input.amount)}**` : "";
    const proofPart = input.ocrSummary ? `, ${input.ocrSummary.toLowerCase()}` : input.proofImage ? " dengan foto bukti" : "";
    const reply =
      input.customReply ??
      `**${payerName}** mencatat **${input.title}**${amtPart}${proofPart} ke dalam **Sejarah**.`;
    next = pushMsg(next, "assistant", reply, {
      proofImage: input.proofImage,
      ocrSummary: input.ocrSummary,
      card: { type: "entry", expenseId: id },
    });
  }

  const after = budgetSnapshot(next.expenses, next.room.budget, now);
  if (next.room.budgetEnabled && next.room.budget > 0 && after.status !== "aman" && after.status !== before.status) {
    next = pushMsg(next, "assistant", budgetAlertText(after.pct, after.target, after.status), {
      card: { type: "budget", ...after },
    });
  }
  return next;
}

/**
 * 1-click Undo: removes the Sejarah log entry, restores exact task state,
 * and broadcasts a synced system notice to shared room chat.
 */
export function cancelEntry(s: AppState, id: string, actorMemberId?: string | null): AppState {
  const target = s.expenses.find((e) => e.id === id);
  if (!target) return s;

  let chores = s.chores;
  let restoredToName: string | null = null;
  if (target.choreId) {
    chores = s.chores.map((c) => {
      if (c.id !== target.choreId) return c;
      if (target.choreAction === "interval_done") {
        const prevId = target.previousAssigneeId ?? c.currentAssigneeId;
        restoredToName = nameOf(s, prevId);
        return {
          ...c,
          currentAssigneeId: prevId,
          lastDoneAt: target.previousLastDoneAt,
        };
      }
      if (target.choreAction === "event_done") {
        const prevId = target.previousAssigneeId ?? c.currentAssigneeId;
        restoredToName = nameOf(s, prevId);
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
  const ownerName = nameOf(s, target.paidBy);
  const actorLabel = actorIsAdmin ? "Admin" : actorMemberId ? nameOf(s, actorMemberId) : "Admin";
  const turnNote = restoredToName ? ` Giliran dikembalikan ke ${restoredToName}.` : "";
  const notice = `${actorLabel} membatalkan catatan '${target.title}' oleh ${ownerName}.${turnNote}`;
  next = pushMsg(next, "system", notice);

  return next;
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
): AppState {
  const c = s.chores.find((x) => x.id === choreId);
  if (!c) return s;

  if (c.mode === "shift") {
    return pushMsg(
      s,
      "assistant",
      `**${c.name}** adalah piket bergilir otomatis (${shiftRemainingLabel(c, s.members, nowDate)}), sehingga tidak perlu ditandai selesai. Gunakan menu **Tukar** jika perlu bertukar periode ini.`,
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
  const payerName = nameOf(s, payerId);
  const nextId = getNextActiveInOrder(c, effectiveId, s.members) ?? c.currentAssigneeId;
  const nextName = nameOf(s, nextId);

  const proofTag = ocrSummary ? `, ${ocrSummary.toLowerCase()}` : proofImage ? ", bukti terlampir" : "";
  const costDetail = cost > 0 ? ` (**${formatRp(cost)}**${proofTag})` : "";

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
        },
      ],
    };

    const reply =
      customReply ??
      `**${payerName}** baru saja menyelesaikan **${c.name}**${costDetail}. Giliran berikutnya (${safeIntervalDays} hari lagi) pindah ke **${nextName}**.`;
    next = pushMsg(next, "assistant", reply, {
      proofImage,
      ocrSummary,
      card: { type: "entry", expenseId },
    });

    const after = budgetSnapshot(next.expenses, next.room.budget, nowMs);
    if (next.room.budgetEnabled && next.room.budget > 0 && after.status !== "aman" && after.status !== before.status) {
      next = pushMsg(next, "assistant", budgetAlertText(after.pct, after.target, after.status), {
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
      },
    ],
  };

  const reply =
    customReply ??
    (isPatungan
      ? `**${payerName}** menyelesaikan **${c.name}** (**${formatRp(cost)}**, masuk patungan). Giliran berikutnya pindah ke **${nextName}**.`
      : `**${payerName}** baru saja menyelesaikan **${c.name}**${costDetail}. Giliran berikutnya pindah ke **${nextName}**.`);
  next = pushMsg(next, "assistant", reply, {
    proofImage,
    ocrSummary,
    card: { type: "entry", expenseId },
  });

  const after = budgetSnapshot(next.expenses, next.room.budget, nowMs);
  if (next.room.budgetEnabled && next.room.budget > 0 && after.status !== "aman" && after.status !== before.status) {
    next = pushMsg(next, "assistant", budgetAlertText(after.pct, after.target, after.status), {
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
): AppState {
  const c = s.chores.find((x) => x.id === choreId);
  if (!c) return s;

  const currentId = getEffectiveAssignee(c, s.members, nowDate);
  const nextId = targetMemberId ?? getNextActiveInOrder(c, currentId, s.members);
  if (!nextId) return s;

  const fromName = nameOf(s, currentId);
  const toName = nameOf(s, nextId);

  if (c.mode === "shift") {
    const { periodIndex } = getShiftInfo(c, s.members, nowDate);
    const updated: Chore = { ...c, periodOverride: { periodIndex, memberId: nextId } };
    const next = { ...s, chores: s.chores.map((x) => (x.id === choreId ? updated : x)) };
    const reply =
      customReply ??
      `Khusus periode ini, piket **${c.name}** ditukar dari **${fromName}** ke **${toName}**. Periode berikutnya kembali mengikuti urutan normal.`;
    return pushMsg(next, "assistant", reply);
  }

  const updated: Chore = { ...c, currentAssigneeId: nextId };
  const next = { ...s, chores: s.chores.map((x) => (x.id === choreId ? updated : x)) };
  const kindWord = c.mode === "event" ? "giliran beli" : "tugas rutin";
  const reply = customReply ?? `Giliran ${kindWord} **${c.name}** ditukar dari **${fromName}** ke **${toName}**.`;
  return pushMsg(next, "assistant", reply);
}

/** Toggle away state; with `announce`, report turns that shifted because the member is away. */
export function setAway(s: AppState, memberId: string, away: boolean, announce = false, now: Date = new Date()): AppState {
  const members = s.members.map((m) => (m.id === memberId ? { ...m, away } : m));
  let next: AppState = { ...s, members };
  if (!announce) return next;
  const moved: string[] = [];
  for (const c of s.chores) {
    const beforeId = getEffectiveAssignee(c, s.members, now);
    const afterId = getEffectiveAssignee(c, members, now);
    if (beforeId && afterId && beforeId !== afterId) {
      moved.push(`- **${c.name}** dialihkan sementara ke **${nameOf(next, afterId)}**`);
    }
  }
  if (moved.length > 0) {
    next = pushMsg(next, "assistant", `Beberapa giliran dialihkan sementara:\n${moved.join("\n")}`);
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
  return { ...s, adminMemberId: targetMemberId };
}

/** Mark an individual roommate's share in a standalone opt-in Patungan bill as Lunas (or Belum bayar). */
export function setPatunganSharePaid(
  s: AppState,
  billId: string,
  memberId: string,
  paid: boolean,
  proof?: ProofMeta,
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
  const memberName = nameOf(s, memberId);
  const shareAmt = bill.shares.find((sh) => sh.memberId === memberId)?.amount ?? 0;
  const msg = paid
    ? `Bagian **${memberName}** untuk patungan **${bill.title}** (**${formatRp(shareAmt)}**) ditandai **Lunas**.`
    : `Status **${memberName}** pada patungan **${bill.title}** dikembalikan ke **Belum bayar**.`;
  return pushMsg(updated, "assistant", msg);
}
