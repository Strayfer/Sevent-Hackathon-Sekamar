import { budgetSnapshot } from "./budget";
import { formatRp } from "./format";
import { type Lang, getLang, tr } from "./i18nCore";
import { activePatunganBills } from "./patungan";
import {
  choreCostLabel,
  choreModeLabel,
  choreModeShortLabel,
  choreStatusLabel,
  getEffectiveAssignee,
  getLocalDateStr,
  isIntervalTaskDue,
} from "./rotation";
import type { AppState, ReminderItem } from "./types";

/** Concise personal reminders for the active roommate across shift, interval, and event modes. */
export function buildReminders(
  s: AppState,
  activeMemberId: string | null,
  now: number,
  lang: Lang = getLang(),
): ReminderItem[] {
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
          title: `${c.name}: ${tr(lang, "Giliran kamu", "Your turn")}`,
          detail: `${choreModeLabel(c, lang)} · ${choreStatusLabel(c, s.members, nowDate, lang)}`,
          level: "info",
          choreId: c.id,
        });
      } else if (c.mode === "interval") {
        if (!isIntervalTaskDue(c, todayStr)) continue;
        items.push({
          kind: "chore",
          title: `${c.name}: ${tr(lang, "Giliran kamu", "Your turn")}`,
          detail: `${choreModeLabel(c, lang)} · ${tr(lang, "Hari ini · Belum beres", "Today · Pending")}`,
          level: "warn",
          choreId: c.id,
        });
      } else {
        const costPart = (c.cost ?? 0) > 0 ? ` · ${choreCostLabel(c, lang)}` : "";
        items.push({
          kind: "chore",
          title: `${c.name}: ${tr(lang, "Giliran kamu", "Your turn")}`,
          detail: `${choreModeShortLabel("event", lang)}${costPart}`,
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
        title: `${tr(lang, "Patungan", "Split bill")} ${bill.title}: ${formatRp(myShare.amount)}`,
        detail: tr(lang, "Status: Belum bayar", "Status: Unpaid"),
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
        title:
          b.status === "lewat"
            ? tr(lang, `Budget melebihi batas (${b.pct}%)`, `Budget exceeded (${b.pct}%)`)
            : tr(lang, `Budget hampir penuh (${b.pct}%)`, `Budget almost full (${b.pct}%)`),
        detail: tr(lang, `${formatRp(b.total)} dari ${formatRp(b.target)}`, `${formatRp(b.total)} of ${formatRp(b.target)}`),
        level: b.status === "lewat" ? "bad" : "warn",
      });
    }
  }

  if (items.length === 0) {
    items.push({
      kind: "ok",
      title: tr(lang, "Semua beres untuk kamu hari ini", "All clear for you today"),
      detail: tr(
        lang,
        "Tidak ada tugas belum beres atau tagihan patungan terbuka.",
        "No pending tasks or open split bills.",
      ),
      level: "info",
    });
  }
  return items;
}
