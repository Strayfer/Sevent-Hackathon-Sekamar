import { buildLiveSitrep, doneChore, getLastPurchase, logEntry, pushMsg, setAway, swapChore } from "./actions";
import { buildResponsibilityReport } from "./analytics";
import { budgetSnapshot, currentMonthExpenses, monthTotal } from "./budget";
import { formatReceiptMismatchMsg, formatRp, isReceiptAmountMatch } from "./format";
import { type Lang, getLang, tr } from "./i18nCore";
import { activePatunganBills, unpaidShareCount } from "./patungan";
import { buildReminders } from "./reminders";
import {
  addLocalDays,
  choreCostLabel,
  choreModeLabel,
  choreModeShortLabel,
  choreStatusLabel,
  formatShortIndoDate,
  getEffectiveAssignee,
  getLocalDateStr,
  getProjectedScheduleForDate,
  isIntervalTaskDue,
  turnLabel,
} from "./rotation";
import type { AppState, Category, Chore, ProofMeta, VerifyReceiptResult } from "./types";

const UNITS: Record<string, number> = { rb: 1000, ribu: 1000, k: 1000, jt: 1000000, juta: 1000000 };

export function parseAmount(text: string): { amount: number; match: string } | null {
  const re = /(?:rp\.?\s*)?(\d{1,3}(?:\.\d{3})+|\d+(?:,\d+)?)\s*(rb|ribu|jt|juta|k)?\b/i;
  const m = text.match(re);
  if (!m) return null;
  const raw = m[1];
  const unit = m[2]?.toLowerCase();
  const num = /^\d{1,3}(\.\d{3})+$/.test(raw)
    ? parseInt(raw.replace(/\./g, ""), 10)
    : parseFloat(raw.replace(",", "."));
  const amount = Math.round(num * (unit ? UNITS[unit] : 1));
  if (!isFinite(amount) || amount < 100) return null;
  return { amount, match: m[0] };
}

export function guessCategory(text: string): Category {
  const t = text.toLowerCase();
  if (/listrik|token|pln|electric/.test(t)) return "Listrik";
  if (/galon|air|pdam|aqua|water/.test(t)) return "Air";
  if (/amenitas|fasilitas|wifi|internet|indihome|biznet|tisu|tissue|bohlam|lampu|baterai|stopkontak|kabel|hanger|gantungan|ember|gayung|keset|sprei|bantal|dispenser|kipas|setrika|amenities/.test(t)) {
    return "Amenitas";
  }
  if (/sabun|pel|sapu|pembersih|deterjen|detergen|sampah|kebersihan|karbol|clean|trash|soap/.test(t)) return "Kebersihan";
  if (/beras|minyak|telur|makan|kopi|teh|gula|mie|sayur|lauk|snack|gas|food|grocer/.test(t)) return "Pangan";
  return "Lainnya";
}

function titleCase(s: string, lang: Lang): string {
  const t = s.trim().replace(/\s+/g, " ");
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : tr(lang, "Pengeluaran", "Expense");
}

export function parseChatExpenseIntent(
  text: string,
  lang: Lang = "id",
): { title: string; amount: number; category: Category; isPatungan: boolean } | null {
  const amt = parseAmount(text);
  if (!amt || amt.amount <= 0) return null;
  const t = text.toLowerCase();
  const isPatungan = /\b(patungan|bagi rata|patung|split)\b/i.test(t);
  const cleaned = titleCase(
    text
      .replace(amt.match, " ")
      .replace(/\b(beli|bayar|bayarin|catat|untuk|buat|tadi|rp|patungan|patung|bagi|rata|bought|buy|paid|log|split)\b/gi, " "),
    lang,
  );
  const title = cleaned || (isPatungan ? tr(lang, "Patungan", "Split Bill") : tr(lang, "Pengeluaran", "Expense"));
  return {
    title,
    amount: amt.amount,
    category: guessCategory(text),
    isPatungan,
  };
}

const STOP_WORDS = new Set([
  "dan",
  "atau",
  "ke",
  "di",
  "dari",
  "yang",
  "untuk",
  "isi",
  "beli",
  "ganti",
  "kamar",
  "and",
  "the",
  "for",
  "buy",
  "bought",
]);

export function matchChoreByText(chores: Chore[], lower: string): Chore | null {
  for (const c of chores) {
    const cname = c.name.toLowerCase();
    if (lower.includes(cname)) return c;
    const words = cname.split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
    if (words.some((w) => lower.includes(w))) return c;
  }
  return null;
}

export interface DuplicateConfirmMatch {
  chore: Chore;
  lastPaidByName: string;
  daysAgo: number;
}

/** Checks if `choreId` is an `event` chore already purchased within the rolling 7-day window. */
export function checkRollingDuplicatePurchase(
  s: AppState,
  choreId: string | undefined,
  nowMs: number,
  lang: Lang = getLang(),
): DuplicateConfirmMatch | null {
  if (!choreId) return null;
  const chore = s.chores.find((c) => c.id === choreId);
  if (!chore || chore.mode !== "event") return null;
  const last = getLastPurchase(s, chore.id, nowMs);
  if (!last || nowMs - last.createdAt > 7 * 86_400_000) return null;
  const daysAgo = Math.max(0, Math.floor((nowMs - last.createdAt) / 86_400_000));
  const lastPaidByName = s.members.find((m) => m.id === last.paidBy)?.name ?? tr(lang, "Penghuni", "Roommate");
  return { chore, lastPaidByName, daysAgo };
}

export function buildDuplicateConfirmReply(
  dup: DuplicateConfirmMatch,
  amount: number | undefined,
  rawText: string | undefined,
  lang: Lang = getLang(),
  wasteSegregated?: boolean,
) {
  const reply = tr(
    lang,
    `Baru dibeli ${dup.daysAgo} hari lalu oleh **${dup.lastPaidByName}** — yakin beli **${dup.chore.name}** lagi?`,
    `Purchased ${dup.daysAgo} ${dup.daysAgo === 1 ? "day" : "days"} ago by **${dup.lastPaidByName}** — buy **${dup.chore.name}** again?`,
  );
  return {
    reply,
    card: {
      type: "duplicate_confirm" as const,
      choreId: dup.chore.id,
      choreName: dup.chore.name,
      lastPaidByName: dup.lastPaidByName,
      daysAgo: dup.daysAgo,
      amount,
      wasteSegregated,
      rawText,
    },
  };
}

/**
 * Local rule-based fallback assistant (used seamlessly if /api/chat fails or times out).
 * Expects user's message to ALREADY be pushed when `skipUserPush` is true.
 */
export function respond(
  s0: AppState,
  activeMemberId: string | null,
  input: string,
  receipt: ProofMeta | null,
  now: number,
  proofImage?: string | null,
  ocrResult?: VerifyReceiptResult | null,
  skipUserPush = false,
  lang: Lang = getLang(),
  forceDuplicate = false,
): { state: AppState; usedReceipt: boolean } {
  const text = input.trim();
  const t = text.toLowerCase();
  const nowDate = new Date(now);
  const todayStr = getLocalDateStr(nowDate);
  const me = s0.members.find((m) => m.id === activeMemberId) ?? null;
  const isAdmin = !!me && me.id === s0.adminMemberId;
  const ocrSummary = ocrResult?.isValidReceipt ? ocrResult.summary : undefined;
  const validProofForPaid = !!proofImage && ocrResult?.isValidReceipt !== false;

  let s = skipUserPush
    ? s0
    : pushMsg(s0, "user", text, {
        senderMemberId: me?.id,
        senderName: me?.name,
        proofImage: proofImage ?? undefined,
        ocrSummary,
      });

  if (!me) {
    return {
      state: pushMsg(
        s,
        "assistant",
        tr(
          lang,
          "Sebelum mulai, tambahkan minimal dua penghuni di **Pengaturan Kamar** terlebih dahulu.",
          "Before starting, add at least two roommates in **Room Settings** first.",
        ),
      ),
      usedReceipt: false,
    };
  }

  // Casual greetings (ID & EN)
  if (
    /^(halo|hai|hi|hey|hello|pagi|selamat pagi|good morning|siang|selamat siang|good afternoon|sore|selamat sore|malam|selamat malam|good evening|assalamualaikum|permisi|p|tes|test)[!.,?\s]*$/i.test(
      t,
    )
  ) {
    const sitrep = buildLiveSitrep(s, me.id, nowDate, lang);
    return {
      state: pushMsg(
        s,
        "assistant",
        `${sitrep.greetingText}\n${tr(lang, "Ada yang ingin dicatat atau disesuaikan?", "Anything you would like to log or update?")}`,
      ),
      usedReceipt: false,
    };
  }

  if (/^(catat belanja|catat pengeluaran|catat aktivitas|tambah pengeluaran|log activity|log expense)$/.test(t)) {
    return {
      state: pushMsg(
        s,
        "assistant",
        tr(
          lang,
          "Silakan ketik barang dan nominalnya langsung di sini, misalnya `Beli galon 20rb` atau `Token listrik 100rb`. Untuk tagihan patungan opsional seperti WiFi, buka formulir di bawah.",
          "Type the item and amount right here, e.g. `Bought water 20k` or `Electricity token 100k`. For optional split bills like WiFi, use the form below.",
        ),
        { card: { type: "manual_cta" } },
      ),
      usedReceipt: false,
    };
  }

  // Responsible consumption / Utilitas & Non-Esensial report intent
  if (/laporan|tanggung jawab|sdg|konsumsi bertanggung|non-esensial|utilitas|responsibility/.test(t)) {
    const rep = buildResponsibilityReport(s, now, lang);
    const nonEssStatus = rep.nonEssential.status === "boros" ? "Boros" : "Hemat";
    return {
      state: pushMsg(
        s,
        "assistant",
        tr(
          lang,
          `Berikut ringkasan **Utilitas & Non-Esensial (${rep.monthLabel})**: total **${formatRp(rep.totalSpend)}** (${rep.purchaseCount} pembelian), penggunaan non-esensial **${formatRp(rep.nonEssential.nonEssentialSpend)}** (**${rep.nonEssential.shareOfSpendPct}%** · **${nonEssStatus}**).`,
          `Here is the **Utilities & Non-Essential (${rep.monthLabel})** summary: total **${formatRp(rep.totalSpend)}** (${rep.purchaseCount} purchases), non-essential spend **${formatRp(rep.nonEssential.nonEssentialSpend)}** (**${rep.nonEssential.shareOfSpendPct}%** · **${nonEssStatus}**).`,
        ),
        { card: { type: "responsibility" } },
      ),
      usedReceipt: false,
    };
  }

  // Calendar / 7-day projection intent
  if (/kalender|calendar|jadwal bulan ini|schedule/.test(t)) {
    const lines: string[] = [];
    for (let offset = 0; offset < 7; offset++) {
      const dStr = addLocalDays(todayStr, offset);
      const projected = getProjectedScheduleForDate(s.chores, s.members, dStr, todayStr);
      const highlights = projected.filter((it) => (it.kind === "shift" ? offset === 0 || it.isHandoff : true));
      if (highlights.length === 0) continue;
      const dateTag =
        offset === 0
          ? `${tr(lang, "Hari ini", "Today")} (${formatShortIndoDate(dStr, lang)})`
          : formatShortIndoDate(dStr, lang);
      const desc = highlights
        .map((it) => {
          const owner = turnLabel(it.assigneeId, s.members, me.id, lang);
          const tag =
            it.kind === "shift" && it.isHandoff && offset > 0
              ? tr(lang, " · Ganti giliran", " · Turn handoff")
              : "";
          return `**${it.chore.name}** (${owner}${tag})`;
        })
        .join(", ");
      lines.push(`- **${dateTag}**: ${desc}`);
    }
    const reply =
      lines.length > 0
        ? tr(
            lang,
            `Ringkasan jadwal **7 hari ke depan**:\n${lines.join("\n")}`,
            `Schedule overview for the **next 7 days**:\n${lines.join("\n")}`,
          )
        : tr(
            lang,
            "Belum ada jadwal piket atau tugas rutin dalam 7 hari ke depan. Buka kalender untuk melihat catatan Sejarah.",
            "No shifts or recurring tasks scheduled in the next 7 days. Open the calendar to view History.",
          );
    return { state: pushMsg(s, "assistant", reply, { card: { type: "calendar_cta" } }), usedReceipt: false };
  }

  if (/pengingat|ringkasan hari ini|reminder|daily summary/.test(t)) {
    const items = buildReminders(s, me.id, now, lang);
    const allClear = items.length === 1 && items[0].kind === "ok";
    const reply = allClear
      ? tr(
          lang,
          `Hari ini semuanya aman untuk **${me.name}**—tidak ada tugas yang belum beres maupun tagihan patungan terbuka.`,
          `All clear today for **${me.name}**—no pending tasks or open split bills.`,
        )
      : tr(lang, `Berikut hal penting untuk **${me.name}** hari ini.`, `Here is what needs attention for **${me.name}** today.`);
    return {
      state: pushMsg(s, "assistant", reply, allClear ? undefined : { card: { type: "reminder", items } }),
      usedReceipt: false,
    };
  }

  if (/(sudah|udah|balik).*(pulang|balik|kembali)|kembali dari|sudah di kamar|i'?m back|back home/.test(t)) {
    s = setAway(s, me.id, false, false, nowDate, lang);
    return {
      state: pushMsg(
        s,
        "assistant",
        tr(
          lang,
          `Selamat datang kembali, **${me.name}**. Statusmu sudah aktif lagi dan kamu masuk kembali ke putaran giliran tugas.`,
          `Welcome back, **${me.name}**. Your status is active again and you are back in the task rotation.`,
        ),
      ),
      usedReceipt: false,
    };
  }

  if (/pulang kampung|mudik|sedang pergi|saya pergi|lagi pergi|libur|away|out of town/.test(t)) {
    s = setAway(s, me.id, true, true, nowDate, lang);
    return {
      state: pushMsg(
        s,
        "assistant",
        tr(
          lang,
          `Baik **${me.name}**, statusmu diubah menjadi **Sedang Pergi**. Giliran tugasmu akan dilewati otomatis sampai kamu kembali.`,
          `Got it **${me.name}**, your status is now **Away**. Your turns will be skipped automatically until you return.`,
        ),
      ),
      usedReceipt: false,
    };
  }

  if (/tukar|swap/.test(t)) {
    const named = matchChoreByText(s.chores, t);
    const target =
      named ??
      s.chores.find((c) => getEffectiveAssignee(c, s.members, nowDate) === me.id) ??
      s.chores[0];
    if (!target) {
      return {
        state: pushMsg(
          s,
          "assistant",
          tr(
            lang,
            "Belum ada daftar tugas di kamar ini. Kamu bisa menambahkannya lewat **Pengaturan Kamar**.",
            "No tasks are configured in this room yet. You can add them in **Room Settings**.",
          ),
        ),
        usedReceipt: false,
      };
    }
    const effId = getEffectiveAssignee(target, s.members, nowDate);
    if (!isAdmin && effId !== me.id) {
      return {
        state: pushMsg(
          s,
          "assistant",
          tr(
            lang,
            `Tugas **${target.name}** saat ini bukan di giliranmu. Hanya penghuni yang bertugas atau Admin Kamar yang dapat menukarnya.`,
            `**${target.name}** is not currently your turn. Only the assigned roommate or Room Admin can swap it.`,
          ),
        ),
        usedReceipt: false,
      };
    }
    const mentionedTarget = s.members.find((m) => m.id !== effId && !m.away && t.includes(m.name.toLowerCase()));
    return { state: swapChore(s, target.id, me.id, mentionedTarget?.id, nowDate, undefined, lang), usedReceipt: false };
  }

  // Named or general completion for interval & event tasks
  if (!parseAmount(text) && /(selesai|beres|sudah|udah|done|finished|completed)/.test(t)) {
    const named = matchChoreByText(s.chores, t);
    if (named) {
      const effId = getEffectiveAssignee(named, s.members, nowDate);
      if (!isAdmin && effId !== me.id) {
        return {
          state: pushMsg(
            s,
            "assistant",
            tr(
              lang,
              `Tugas **${named.name}** saat ini bukan di giliranmu. Hanya penghuni yang bertugas atau Admin Kamar yang dapat menandainya selesai.`,
              `**${named.name}** is not currently your turn. Only the assigned roommate or Room Admin can mark it done.`,
            ),
          ),
          usedReceipt: false,
        };
      }
      if (named.mode !== "shift" && (named.cost ?? 0) > 0 && s.room.requireTransactionProof && !validProofForPaid) {
        return {
          state: pushMsg(
            s,
            "assistant",
            tr(
              lang,
              `Kamar ini mewajibkan bukti transaksi yang valid untuk **${named.name}**. Lampirkan foto struk/QRIS lewat ikon klip di kolom chat, atau klik **Unggah Bukti** pada daftar **Giliran**.`,
              `This room requires a valid transaction receipt for **${named.name}**. Attach a receipt/QRIS photo via the paperclip icon, or click **Upload Proof** in **Turns**.`,
            ),
            { card: { type: "chores" } },
          ),
          usedReceipt: false,
        };
      }
      if (
        named.mode !== "shift" &&
        (named.cost ?? 0) > 0 &&
        validProofForPaid &&
        ocrResult &&
        !isReceiptAmountMatch(ocrResult.amount, named.cost)
      ) {
        return {
          state: pushMsg(s, "assistant", formatReceiptMismatchMsg(ocrResult.amount, named.cost, lang)),
          usedReceipt: false,
        };
      }
      const mentionedMember = isAdmin ? s.members.find((m) => t.includes(m.name.toLowerCase())) : undefined;
      const actorId = mentionedMember?.id ?? effId ?? me.id;
      if (!forceDuplicate && named.mode === "event") {
        const dup = checkRollingDuplicatePurchase(s, named.id, now, lang);
        if (dup) {
          const payload = buildDuplicateConfirmReply(dup, named.cost, text, lang);
          return {
            state: pushMsg(s, "assistant", payload.reply, { card: payload.card }),
            usedReceipt: false,
          };
        }
      }
      return {
        state: doneChore(
          s,
          named.id,
          me.id,
          actorId,
          receipt ?? undefined,
          nowDate,
          undefined,
          proofImage ?? undefined,
          ocrSummary,
          undefined,
          lang,
        ),
        usedReceipt: !!(receipt || proofImage),
      };
    }
    if (/^(selesai|sudah selesai|udah selesai|done|finished)|tugas.*selesai|task.*done/.test(t)) {
      const mine =
        s.chores.find(
          (c) =>
            c.mode === "interval" &&
            isIntervalTaskDue(c, todayStr) &&
            getEffectiveAssignee(c, s.members, nowDate) === me.id,
        ) ??
        s.chores.find(
          (c) => c.mode === "event" && getEffectiveAssignee(c, s.members, nowDate) === me.id,
        );
      if (!mine) {
        return {
          state: pushMsg(
            s,
            "assistant",
            tr(
              lang,
              "Saat ini tidak ada tugas rutin atau giliran beli yang menunggu selesai di **Giliran kamu**. Ketik `Giliran hari ini` untuk melihat daftar lengkapnya.",
              "There are no recurring tasks or purchase turns waiting on **Your turn** right now. Type `Today's turns` to view the full list.",
            ),
          ),
          usedReceipt: false,
        };
      }
      if ((mine.cost ?? 0) > 0 && s.room.requireTransactionProof && !validProofForPaid) {
        return {
          state: pushMsg(
            s,
            "assistant",
            tr(
              lang,
              `Kamar ini mewajibkan bukti transaksi yang valid untuk **${mine.name}**. Lampirkan foto struk/QRIS lewat ikon klip di kolom chat, atau klik **Unggah Bukti** di daftar **Giliran**.`,
              `This room requires a valid transaction receipt for **${mine.name}**. Attach a receipt/QRIS photo via the paperclip icon, or click **Upload Proof** in **Turns**.`,
            ),
            { card: { type: "chores" } },
          ),
          usedReceipt: false,
        };
      }
      if ((mine.cost ?? 0) > 0 && validProofForPaid && ocrResult && !isReceiptAmountMatch(ocrResult.amount, mine.cost)) {
        return {
          state: pushMsg(s, "assistant", formatReceiptMismatchMsg(ocrResult.amount, mine.cost, lang)),
          usedReceipt: false,
        };
      }
      if (!forceDuplicate && mine.mode === "event") {
        const dup = checkRollingDuplicatePurchase(s, mine.id, now, lang);
        if (dup) {
          const payload = buildDuplicateConfirmReply(dup, mine.cost, text, lang);
          return {
            state: pushMsg(s, "assistant", payload.reply, { card: payload.card }),
            usedReceipt: false,
          };
        }
      }
      return {
        state: doneChore(
          s,
          mine.id,
          me.id,
          me.id,
          receipt ?? undefined,
          nowDate,
          undefined,
          proofImage ?? undefined,
          ocrSummary,
          undefined,
          lang,
        ),
        usedReceipt: !!(receipt || proofImage),
      };
    }
  }

  // Turn inquiries
  if (/giliran|piket|jadwal|turn|chore|duty/.test(t)) {
    if (s.chores.length === 0) {
      return {
        state: pushMsg(
          s,
          "assistant",
          tr(
            lang,
            "Belum ada daftar tugas yang diatur untuk kamar ini. Kamu bisa menambahkannya di **Pengaturan Kamar**.",
            "No tasks have been configured for this room yet. You can add them in **Room Settings**.",
          ),
          { card: { type: "chores" } },
        ),
        usedReceipt: false,
      };
    }
    const bullets = s.chores.map((c) => {
      const effId = getEffectiveAssignee(c, s.members, nowDate);
      const owner = `**${turnLabel(effId, s.members, me.id, lang)}**`;
      if (c.mode === "shift") {
        return `- **${c.name}**: ${owner} (${choreModeLabel(c, lang)} · ${choreStatusLabel(c, s.members, nowDate, lang)})`;
      }
      if (c.mode === "interval") {
        const status = choreStatusLabel(c, s.members, nowDate, lang);
        const statusFmt = isIntervalTaskDue(c, todayStr) ? `**${status}**` : status;
        return `- **${c.name}**: ${owner} (${choreModeLabel(c, lang)} · ${statusFmt})`;
      }
      const costTag = (c.cost ?? 0) > 0 ? ` · **${choreCostLabel(c, lang)}**` : "";
      return `- **${c.name}**: ${owner} (${choreModeShortLabel("event", lang)}${costTag})`;
    });
    const intro =
      s.chores.length >= 2
        ? tr(
            lang,
            `Berikut jadwal piket bergilir, tugas rutin, dan giliran beli kamar:\n${bullets.join("\n")}`,
            `Here is the room's rotating shifts, recurring tasks, and purchase turns:\n${bullets.join("\n")}`,
          )
        : tr(lang, `Saat ini ${bullets[0].slice(2)}.`, `Currently ${bullets[0].slice(2)}.`);
    return { state: pushMsg(s, "assistant", intro, { card: { type: "chores" } }), usedReceipt: false };
  }

  if (/sejarah|aktivitas|pengeluaran bulan ini|catatan bulan ini|history|monthly history|expenses/.test(t)) {
    const entries = currentMonthExpenses(s.expenses, now);
    const total = monthTotal(s.expenses, now);
    if (entries.length === 0) {
      return {
        state: pushMsg(
          s,
          "assistant",
          tr(
            lang,
            "Belum ada catatan aktivitas maupun pengeluaran di bulan ini.",
            "No activity or expense entries recorded this month yet.",
          ),
        ),
        usedReceipt: false,
      };
    }
    const reply = tr(
      lang,
      `Bulan ini tercatat **${entries.length} aktivitas** dengan total pengeluaran kamar **${formatRp(total)}**.`,
      `This month has **${entries.length} ${entries.length === 1 ? "entry" : "entries"}** totaling **${formatRp(total)}**.`,
    );
    return { state: pushMsg(s, "assistant", reply, { card: { type: "sejarah" } }), usedReceipt: false };
  }

  if (/patungan|tagihan|split bill|bills/.test(t) && !parseAmount(text)) {
    const bills = activePatunganBills(s.expenses);
    if (bills.length === 0) {
      return {
        state: pushMsg(
          s,
          "assistant",
          tr(
            lang,
            "Saat ini tidak ada tagihan patungan aktif. Jika ada biaya bersama seperti WiFi, aktifkan opsi **Jadikan Patungan** saat mencatat aktivitas.",
            "There are no active split bills right now. For shared costs like WiFi, enable **Split Bill** when logging an activity.",
          ),
          { card: { type: "manual_cta" } },
        ),
        usedReceipt: false,
      };
    }
    const bullets = bills.map((b) => {
      const unpaid = unpaidShareCount(b);
      const status =
        unpaid === 0
          ? tr(lang, "**Lunas**", "**Paid**")
          : tr(lang, `${unpaid} belum bayar`, `${unpaid} unpaid`);
      return `- **${b.title}**: **${formatRp(b.amount)}** (${status})`;
    });
    const reply =
      bills.length >= 2
        ? tr(
            lang,
            `Ada **${bills.length} patungan aktif** saat ini:\n${bullets.join("\n")}`,
            `There are **${bills.length} active split bills** right now:\n${bullets.join("\n")}`,
          )
        : tr(
            lang,
            `Ada 1 patungan aktif saat ini: ${bullets[0].slice(2)}.`,
            `There is 1 active split bill right now: ${bullets[0].slice(2)}.`,
          );
    return { state: pushMsg(s, "assistant", reply, { card: { type: "patungan" } }), usedReceipt: false };
  }

  if (/grafik|chart|rincian pengeluaran|breakdown/.test(t) && !parseAmount(text)) {
    const b = budgetSnapshot(s.expenses, s.room.budget, now);
    const reply = tr(
      lang,
      `Berikut grafik pengeluaran bulan ini dengan total **${formatRp(b.total)}**.`,
      `Here is this month's spending chart totaling **${formatRp(b.total)}**.`,
    );
    return {
      state: pushMsg(s, "assistant", reply, { card: { type: "budget_chart" } }),
      usedReceipt: false,
    };
  }

  if (/konsumsi|anggaran|budget/.test(t) && !parseAmount(text)) {
    const b = budgetSnapshot(s.expenses, s.room.budget, now);
    const rem = s.room.budget - b.total;
    const reply =
      s.room.budget <= 0
        ? tr(
            lang,
            `Total konsumsi bulan ini sebesar **${formatRp(b.total)}** (**Tanpa batas**).`,
            `Total consumption this month is **${formatRp(b.total)}** (**No cap**).`,
          )
        : rem < 0
          ? tr(
              lang,
              `Konsumsi bulan ini mencapai **${formatRp(b.total)}** (**${b.pct}%** · **Lewat ${formatRp(Math.abs(rem))}** dari **${formatRp(b.target)}**).`,
              `This month's consumption reached **${formatRp(b.total)}** (**${b.pct}%** · **Over by ${formatRp(Math.abs(rem))}** of **${formatRp(b.target)}**).`,
            )
          : b.status === "hampir"
            ? tr(
                lang,
                `Anggaran bulan ini sudah terpakai **${b.pct}%** (**Hampir penuh**). Sisa **${formatRp(rem)}** dari **${formatRp(b.target)}**.`,
                `This month's budget is **${b.pct}%** used (**Almost full**). **${formatRp(rem)}** left of **${formatRp(b.target)}**.`,
              )
            : tr(
                lang,
                `Anggaran bulan ini masih **Aman** di **${b.pct}%**, sisa **${formatRp(rem)}** dari **${formatRp(b.target)}**.`,
                `This month's budget is **On track** at **${b.pct}%**, **${formatRp(rem)}** left of **${formatRp(b.target)}**.`,
              );
    return {
      state: pushMsg(s, "assistant", reply, { card: { type: "budget", ...b } }),
      usedReceipt: false,
    };
  }

  const parsedExp = parseChatExpenseIntent(text, lang);
  if (parsedExp) {
    if (parsedExp.amount > 0 && validProofForPaid && ocrResult && !isReceiptAmountMatch(ocrResult.amount, parsedExp.amount)) {
      return {
        state: pushMsg(s, "assistant", formatReceiptMismatchMsg(ocrResult.amount, parsedExp.amount, lang)),
        usedReceipt: false,
      };
    }

    if (parsedExp.amount > 0 && s.room.requireTransactionProof && !isAdmin && !validProofForPaid) {
      return {
        state: pushMsg(
          s,
          "assistant",
          parsedExp.isPatungan
            ? tr(
                lang,
                "Unggah bukti struk/QRIS untuk patungan ini dulu.",
                "Upload a receipt/QRIS proof for this split bill first.",
              )
            : tr(
                lang,
                "Unggah bukti struk/QRIS untuk pengeluaran ini dulu.",
                "Upload a receipt/QRIS proof for this expense first.",
              ),
          { card: { type: "manual_cta" } },
        ),
        usedReceipt: false,
      };
    }

    const matchedChore = matchChoreByText(s.chores, t);
    if (!forceDuplicate && matchedChore?.mode === "event") {
      const dup = checkRollingDuplicatePurchase(s, matchedChore.id, now, lang);
      if (dup) {
        const payload = buildDuplicateConfirmReply(dup, parsedExp.amount, text, lang);
        return {
          state: pushMsg(s, "assistant", payload.reply, { card: payload.card }),
          usedReceipt: false,
        };
      }
    }
    const activeIds = s.members.filter((m) => !m.away).map((m) => m.id);
    if (!activeIds.includes(me.id)) activeIds.push(me.id);

    const state = logEntry(s, {
      title: parsedExp.title,
      category: parsedExp.category,
      amount: parsedExp.amount,
      paidBy: me.id,
      activeMemberId: me.id,
      isPatungan: parsedExp.isPatungan,
      participants: parsedExp.isPatungan ? activeIds : undefined,
      receipt: receipt ?? undefined,
      proofImage: proofImage ?? undefined,
      ocrSummary,
      lang,
    });
    return { state, usedReceipt: !!(receipt || proofImage) };
  }

  return {
    state: pushMsg(
      s,
      "assistant",
      proofImage || receipt
        ? tr(
            lang,
            "Foto bukti sudah siap di kolom chat. Ketik nama barang dan nominalnya, misalnya `Beli galon 20rb`.",
            "Your receipt photo is attached. Type the item and amount, e.g. `Bought water 20k`.",
          )
        : tr(
            lang,
            "Saya belum menangkap maksud pesanmu. Coba ketik `Giliran hari ini`, `Lihat kalender`, `Sejarah bulan ini`, `Tukar jadwal`, atau catat langsung seperti `Beli galon 20rb`.",
            "I didn't quite catch that. Try `Today's turns`, `Open calendar`, `Monthly history`, `Swap turn`, or log directly like `Bought water 20k`.",
          ),
    ),
    usedReceipt: false,
  };
}
