import { currentMonthExpenses, monthTotal } from "./budget";
import { formatDate, formatRp } from "./format";
import { activePatunganBills } from "./patungan";
import {
  choreCostLabel,
  choreModeLabel,
  choreStatusLabel,
  getEffectiveAssignee,
  getIntervalInfo,
  getShiftInfo,
  getSuccessionQueue,
} from "./rotation";
import type { AppState } from "./types";

const nm = (s: AppState, id: string | null | undefined) =>
  s.members.find((m) => m.id === id)?.name ?? "Penghuni";

/** Clean plain-text Bahasa Indonesia Sejarah summary ready to paste into WhatsApp. */
export function formatSejarahWhatsApp(s: AppState, now: number): string {
  const room = s.room.name.trim() || "Sekamar";
  const entries = currentMonthExpenses(s.expenses, now).slice().reverse();
  const total = monthTotal(s.expenses, now);
  if (entries.length === 0) {
    return `*Sejarah Kamar - ${room}*\n\nBelum ada catatan aktivitas bulan ini.`;
  }
  const lines = entries.map((e) => {
    const amt = e.amount > 0 ? ` · ${formatRp(e.amount)}` : " · Gratis";
    const tag = e.isPatungan ? " [Patungan]" : "";
    return `- ${formatDate(e.createdAt)}: ${e.title}${amt} (${nm(s, e.paidBy)})${tag}`;
  });
  return [
    `*Sejarah Bulan Ini - ${room}*`,
    `Total pengeluaran: ${formatRp(total)}`,
    "",
    ...lines,
  ].join("\n");
}

/** Clean plain-text Bahasa Indonesia standalone Patungan checklist for WhatsApp. */
export function formatPatunganWhatsApp(s: AppState): string {
  const room = s.room.name.trim() || "Sekamar";
  const bills = activePatunganBills(s.expenses);
  if (bills.length === 0) {
    return `*Patungan - ${room}*\n\nTidak ada tagihan patungan aktif saat ini.`;
  }
  const blocks = bills.map((b) => {
    const rows = (b.shares ?? []).map(
      (sh) => `  - ${nm(s, sh.memberId)}: ${formatRp(sh.amount)} (${sh.paid ? "Lunas" : "Belum bayar"})`,
    );
    return [`*${b.title}* (${formatRp(b.amount)}, dibayar ${nm(s, b.paidBy)})`, ...rows].join("\n");
  });
  return [`*Daftar Patungan - ${room}*`, "", ...blocks].join("\n\n");
}

/** Clean plain-text Bahasa Indonesia schedule summary with succession chain for WhatsApp across all 3 modes. */
export function formatGiliranWhatsApp(s: AppState, now: number): string {
  const room = s.room.name.trim() || "Sekamar";
  if (s.chores.length === 0) {
    return `*Giliran Tugas - ${room}*\n\nBelum ada daftar tugas yang diatur.`;
  }
  const nowDate = new Date(now);
  const lines = s.chores.map((c) => {
    const effId = getEffectiveAssignee(c, s.members, nowDate);
    const who = nm(s, effId);
    const meta: string[] = [choreModeLabel(c)];
    if (c.mode !== "event") meta.push(choreStatusLabel(c, s.members, nowDate));
    if ((c.cost ?? 0) > 0) meta.push(choreCostLabel(c));
    const q = getSuccessionQueue(c, s.members, nowDate);
    const chain = q.upcomingIds.length > 0 ? `\n  Urutan lanjut: ${q.upcomingIds.map((id) => nm(s, id)).join(" -> ")}` : "";
    return `- ${c.name}: Giliran ${who} (${meta.join(" · ")})${chain}`;
  });
  return [`*Giliran Tugas - ${room}*`, "", ...lines].join("\n");
}

/** Single-task reminder message formatted cleanly in Sekamar's tone for wa.me deep link or clipboard copy. */
export function formatTaskReminderWhatsApp({
  roomName,
  assigneeName,
  taskTitle,
  amount,
  dueStatus,
  origin,
}: {
  roomName: string;
  assigneeName: string;
  taskTitle: string;
  amount: number;
  dueStatus: string;
  origin: string;
}): string {
  const cleanRoom = roomName.trim() || "Sekamar";
  if (amount > 0) {
    return `Pengingat Sekamar (Kamar ${cleanRoom}): Giliran *${assigneeName}* untuk *${taskTitle}* (${formatRp(amount)}, ${dueStatus}). Cek dan unggah bukti di: ${origin}`;
  }
  return `Pengingat Sekamar (Kamar ${cleanRoom}): Giliran *${assigneeName}* untuk *${taskTitle}* (${dueStatus}). Cek detailnya di: ${origin}`;
}

export function buildWhatsAppDeepLink(message: string): string {
  return `https://wa.me/?text=${encodeURIComponent(message)}`;
}

const BRIEFING_DAYS = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const BRIEFING_MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

/** Clean daily room briefing for WhatsApp listing all active turns & tasks due today across the room. */
export function formatDailyBriefingWhatsApp(s: AppState, now: number, origin = ""): string {
  const room = s.room.name.trim() || "Sekamar";
  const nowDate = new Date(now);
  const dateLabel = `${BRIEFING_DAYS[nowDate.getDay()]}, ${nowDate.getDate()} ${BRIEFING_MONTHS[nowDate.getMonth()]} ${nowDate.getFullYear()}`;

  if (s.chores.length === 0) {
    return `*Pengingat Sekamar · Kamar ${room}*\n${dateLabel}\n\nBelum ada tugas yang diatur.${origin ? `\n\nCek di: ${origin}` : ""}`;
  }

  const shifts: string[] = [];
  const dueIntervals: string[] = [];
  const upcomingIntervals: string[] = [];
  const events: string[] = [];

  for (const c of s.chores) {
    const effId = getEffectiveAssignee(c, s.members, nowDate);
    const who = nm(s, effId);
    const costPart = (c.cost ?? 0) > 0 ? ` (${formatRp(c.cost)})` : "";

    if (c.mode === "shift") {
      const info = getShiftInfo(c, s.members, nowDate);
      const rem = info.daysRemaining === 1 ? "hari terakhir" : `sisa ${info.daysRemaining} hari`;
      shifts.push(`• *${c.name}* — *${who}* (${rem})`);
    } else if (c.mode === "interval") {
      const info = getIntervalInfo(c, nowDate);
      if (info.isDue) {
        dueIntervals.push(`• *${c.name}* — *${who}*${costPart} (jadwal hari ini)`);
      } else {
        upcomingIntervals.push(`• ${c.name} — ${who}${costPart} (${info.daysUntilDue} hari lagi)`);
      }
    } else {
      events.push(`• *${c.name}* — *${who}*${costPart}`);
    }
  }

  const sections: string[] = [`*Pengingat Harian Sekamar · Kamar ${room}*`, dateLabel];

  if (shifts.length > 0) {
    sections.push(["", "*Piket Aktif:*", ...shifts].join("\n"));
  }
  if (dueIntervals.length > 0) {
    sections.push(["", "*Tugas Rutin Hari Ini:*", ...dueIntervals].join("\n"));
  } else if (upcomingIntervals.length > 0) {
    sections.push(["", "*Tugas Rutin Berikutnya:*", ...upcomingIntervals].join("\n"));
  }
  if (events.length > 0) {
    sections.push(["", "*Giliran Beli Menunggu:*", ...events].join("\n"));
  }
  if (origin) {
    sections.push(`\nCek detail & unggah bukti di: ${origin}`);
  }

  return sections.join("\n");
}
