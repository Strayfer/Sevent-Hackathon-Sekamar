import { budgetSnapshot } from "./budget";
import { formatRp } from "./format";
import { activePatunganBills } from "./patungan";
import {
  choreCostLabel,
  choreModeLabel,
  choreStatusLabel,
  getEffectiveAssignee,
  getLocalDateStr,
  isIntervalTaskDue,
} from "./rotation";
import type { AppState, ReminderItem } from "./types";

/** Concise personal reminders for the active roommate across shift, interval, and event modes. */
export function buildReminders(s: AppState, activeMemberId: string | null, now: number): ReminderItem[] {
  const items: ReminderItem[] = [];
  const nowDate = new Date(now);
  const todayStr = getLocalDateStr(nowDate);
  const me = activeMemberId;

  if (me) {
    for (const c of s.chores) {
      const effId = getEffectiveAssignee(c, s.members, nowDate);
      if (effId !== me) continue;
      if (c.mode === "shift") {
        items.push({
          kind: "chore",
          title: `${c.name}: Giliran kamu`,
          detail: `${choreModeLabel(c)} · ${choreStatusLabel(c, s.members, nowDate)}`,
          level: "info",
          choreId: c.id,
        });
      } else if (c.mode === "interval") {
        if (!isIntervalTaskDue(c, todayStr)) continue;
        items.push({
          kind: "chore",
          title: `${c.name}: Giliran kamu`,
          detail: `${choreModeLabel(c)} · Hari ini · Belum beres`,
          level: "warn",
          choreId: c.id,
        });
      } else {
        const costPart = (c.cost ?? 0) > 0 ? ` · ${choreCostLabel(c)}` : "";
        items.push({
          kind: "chore",
          title: `${c.name}: Giliran kamu`,
          detail: `Giliran Beli${costPart}`,
          level: "info",
          choreId: c.id,
        });
      }
    }

    for (const bill of activePatunganBills(s.expenses)) {
      const myShare = (bill.shares ?? []).find((sh) => sh.memberId === me && !sh.paid);
      if (!myShare) continue;
      items.push({
        kind: "patungan",
        title: `Patungan ${bill.title}: ${formatRp(myShare.amount)}`,
        detail: "Status: Belum bayar",
        level: "warn",
        billId: bill.id,
      });
    }
  }

  if (s.room.budgetEnabled && s.room.budget > 0) {
    const b = budgetSnapshot(s.expenses, s.room.budget, now);
    if (b.status !== "aman") {
      items.push({
        kind: "budget",
        title: b.status === "lewat" ? `Budget melebihi batas (${b.pct}%)` : `Budget hampir penuh (${b.pct}%)`,
        detail: `${formatRp(b.total)} dari ${formatRp(b.target)}`,
        level: b.status === "lewat" ? "bad" : "warn",
      });
    }
  }

  if (items.length === 0) {
    items.push({
      kind: "ok",
      title: "Semua beres untuk kamu hari ini",
      detail: "Tidak ada tugas belum beres atau tagihan patungan terbuka.",
      level: "info",
    });
  }
  return items;
}
