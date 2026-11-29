import { buildLiveSitrep, doneChore, logEntry, pushMsg, setAway, swapChore } from "./actions";
import { budgetSnapshot, currentMonthExpenses, monthTotal } from "./budget";
import { formatRp } from "./format";
import { activePatunganBills, unpaidShareCount } from "./patungan";
import { buildReminders } from "./reminders";
import {
  addLocalDays,
  choreCostLabel,
  choreModeLabel,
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
  if (/listrik|token|pln/.test(t)) return "Listrik";
  if (/galon|air|pdam|aqua/.test(t)) return "Air";
  if (/sabun|pel|sapu|pembersih|deterjen|sampah|tisu|kebersihan|karbol/.test(t)) return "Kebersihan";
  if (/beras|minyak|telur|makan|kopi|teh|gula|mie|sayur|lauk|snack|gas/.test(t)) return "Pangan";
  return "Lainnya";
}

function titleCase(s: string): string {
  const t = s.trim().replace(/\s+/g, " ");
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : "Pengeluaran";
}

const STOP_WORDS = new Set(["dan", "atau", "ke", "di", "dari", "yang", "untuk", "isi", "beli", "ganti", "kamar"]);

function matchChoreByText(chores: Chore[], lower: string): Chore | null {
  for (const c of chores) {
    const cname = c.name.toLowerCase();
    if (lower.includes(cname)) return c;
    const words = cname.split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
    if (words.some((w) => lower.includes(w))) return c;
  }
  return null;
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
        "Sebelum mulai, tambahkan minimal dua penghuni di **Pengaturan Kamar** lalu pilih namamu lewat tombol **Penghuni** di kiri bawah.",
      ),
      usedReceipt: false,
    };
  }

  // Casual Indonesian greetings
  if (
    /^(halo|hai|hi|hey|pagi|selamat pagi|siang|selamat siang|sore|selamat sore|malam|selamat malam|assalamualaikum|permisi|p|tes|test)[!.,?\s]*$/i.test(
      t,
    )
  ) {
    const sitrep = buildLiveSitrep(s, me.id, nowDate);
    return {
      state: pushMsg(s, "assistant", `${sitrep.greetingText} Ada yang ingin dicatat atau disesuaikan?`),
      usedReceipt: false,
    };
  }

  if (/^(catat belanja|catat pengeluaran|catat aktivitas|tambah pengeluaran)$/.test(t)) {
    return {
      state: pushMsg(
        s,
        "assistant",
        "Silakan ketik barang dan nominalnya langsung di sini, misalnya `Beli galon 20rb` atau `Token listrik 100rb`. Untuk tagihan patungan opsional seperti WiFi, buka formulir di bawah.",
        { card: { type: "manual_cta" } },
      ),
      usedReceipt: false,
    };
  }

  // Calendar / 7-day projection intent
  if (/kalender|jadwal bulan ini/.test(t)) {
    const lines: string[] = [];
    for (let offset = 0; offset < 7; offset++) {
      const dStr = addLocalDays(todayStr, offset);
      const projected = getProjectedScheduleForDate(s.chores, s.members, dStr, todayStr);
      const highlights = projected.filter((it) => (it.kind === "shift" ? offset === 0 || it.isHandoff : true));
      if (highlights.length === 0) continue;
      const dateTag = offset === 0 ? `Hari ini (${formatShortIndoDate(dStr)})` : formatShortIndoDate(dStr);
      const desc = highlights
        .map((it) => {
          const owner = turnLabel(it.assigneeId, s.members, me.id);
          const tag = it.kind === "shift" && it.isHandoff && offset > 0 ? " · Ganti giliran" : "";
          return `**${it.chore.name}** (${owner}${tag})`;
        })
        .join(", ");
      lines.push(`- **${dateTag}**: ${desc}`);
    }
    const reply =
      lines.length > 0
        ? `Ringkasan jadwal **7 hari ke depan**:\n${lines.join("\n")}`
        : "Belum ada jadwal piket atau tugas rutin dalam 7 hari ke depan. Buka kalender untuk melihat catatan Sejarah.";
    return { state: pushMsg(s, "assistant", reply, { card: { type: "calendar_cta" } }), usedReceipt: false };
  }

  if (/pengingat|ringkasan hari ini/.test(t)) {
    const items = buildReminders(s, me.id, now);
    const allClear = items.length === 1 && items[0].kind === "ok";
    const reply = allClear
      ? `Hari ini semuanya aman untuk **${me.name}**—tidak ada tugas yang belum beres maupun tagihan patungan terbuka.`
      : `Berikut hal penting untuk **${me.name}** hari ini.`;
    return {
      state: pushMsg(s, "assistant", reply, allClear ? undefined : { card: { type: "reminder", items } }),
      usedReceipt: false,
    };
  }

  if (/(sudah|udah|balik).*(pulang|balik|kembali)|kembali dari|sudah di kamar/.test(t)) {
    s = setAway(s, me.id, false, false, nowDate);
    return {
      state: pushMsg(
        s,
        "assistant",
        `Selamat datang kembali, **${me.name}**. Statusmu sudah aktif lagi dan kamu masuk kembali ke putaran giliran tugas.`,
      ),
      usedReceipt: false,
    };
  }

  if (/pulang kampung|mudik|sedang pergi|saya pergi|lagi pergi|libur/.test(t)) {
    s = setAway(s, me.id, true, true, nowDate);
    return {
      state: pushMsg(
        s,
        "assistant",
        `Baik **${me.name}**, statusmu diubah menjadi **Sedang Pergi**. Giliran tugasmu akan dilewati otomatis sampai kamu kembali.`,
      ),
      usedReceipt: false,
    };
  }

  if (/tukar/.test(t)) {
    const named = matchChoreByText(s.chores, t);
    const target =
      named ??
      s.chores.find((c) => getEffectiveAssignee(c, s.members, nowDate) === me.id) ??
      s.chores[0];
    if (!target) {
      return {
        state: pushMsg(s, "assistant", "Belum ada daftar tugas di kamar ini. Kamu bisa menambahkannya lewat **Pengaturan Kamar**."),
        usedReceipt: false,
      };
    }
    const effId = getEffectiveAssignee(target, s.members, nowDate);
    if (!isAdmin && effId !== me.id) {
      return {
        state: pushMsg(
          s,
          "assistant",
          `Tugas **${target.name}** saat ini bukan di giliranmu. Hanya penghuni yang bertugas atau Admin Kamar yang dapat menukarnya.`,
        ),
        usedReceipt: false,
      };
    }
    const mentionedTarget = s.members.find((m) => m.id !== effId && !m.away && t.includes(m.name.toLowerCase()));
    return { state: swapChore(s, target.id, me.id, mentionedTarget?.id, nowDate), usedReceipt: false };
  }

  // Named or general completion for interval & event tasks
  if (!parseAmount(text) && /(selesai|beres|sudah|udah)/.test(t)) {
    const named = matchChoreByText(s.chores, t);
    if (named) {
      const effId = getEffectiveAssignee(named, s.members, nowDate);
      if (!isAdmin && effId !== me.id) {
        return {
          state: pushMsg(
            s,
            "assistant",
            `Tugas **${named.name}** saat ini bukan di giliranmu. Hanya penghuni yang bertugas atau Admin Kamar yang dapat menandainya selesai.`,
          ),
          usedReceipt: false,
        };
      }
      if (named.mode !== "shift" && (named.cost ?? 0) > 0 && s.room.requireTransactionProof && !validProofForPaid) {
        return {
          state: pushMsg(
            s,
            "assistant",
            `Kamar ini mewajibkan bukti transaksi yang valid untuk **${named.name}**. Lampirkan foto struk/QRIS lewat ikon klip di kolom chat, atau klik **Unggah Bukti** pada daftar **Giliran**.`,
            { card: { type: "chores" } },
          ),
          usedReceipt: false,
        };
      }
      const mentionedMember = isAdmin ? s.members.find((m) => t.includes(m.name.toLowerCase())) : undefined;
      const actorId = mentionedMember?.id ?? effId ?? me.id;
      return {
        state: doneChore(
          s,
          named.id,
          me.id,
          actorId,
          receipt ?? undefined,
          nowDate,
          ocrResult?.amount ?? undefined,
          proofImage ?? undefined,
          ocrSummary,
        ),
        usedReceipt: !!(receipt || proofImage),
      };
    }
    if (/^(selesai|sudah selesai|udah selesai)|tugas.*selesai/.test(t)) {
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
            "Saat ini tidak ada tugas rutin atau giliran beli yang menunggu selesai di **Giliran kamu**. Ketik `Giliran hari ini` untuk melihat daftar lengkapnya.",
          ),
          usedReceipt: false,
        };
      }
      if ((mine.cost ?? 0) > 0 && s.room.requireTransactionProof && !validProofForPaid) {
        return {
          state: pushMsg(
            s,
            "assistant",
            `Kamar ini mewajibkan bukti transaksi yang valid untuk **${mine.name}**. Lampirkan foto struk/QRIS lewat ikon klip di kolom chat, atau klik **Unggah Bukti** di daftar **Giliran**.`,
            { card: { type: "chores" } },
          ),
          usedReceipt: false,
        };
      }
      return {
        state: doneChore(
          s,
          mine.id,
          me.id,
          me.id,
          receipt ?? undefined,
          nowDate,
          ocrResult?.amount ?? undefined,
          proofImage ?? undefined,
          ocrSummary,
        ),
        usedReceipt: !!(receipt || proofImage),
      };
    }
  }

  // Turn inquiries
  if (/giliran|piket|jadwal/.test(t)) {
    if (s.chores.length === 0) {
      return {
        state: pushMsg(
          s,
          "assistant",
          "Belum ada daftar tugas yang diatur untuk kamar ini. Kamu bisa menambahkannya di **Pengaturan Kamar**.",
          { card: { type: "chores" } },
        ),
        usedReceipt: false,
      };
    }
    const bullets = s.chores.map((c) => {
      const effId = getEffectiveAssignee(c, s.members, nowDate);
      const owner = `**${turnLabel(effId, s.members, me.id)}**`;
      if (c.mode === "shift") {
        return `- **${c.name}**: ${owner} (${choreModeLabel(c)} · ${choreStatusLabel(c, s.members, nowDate)})`;
      }
      if (c.mode === "interval") {
        const status = choreStatusLabel(c, s.members, nowDate);
        const statusFmt = isIntervalTaskDue(c, todayStr) ? `**${status}**` : status;
        return `- **${c.name}**: ${owner} (${choreModeLabel(c)} · ${statusFmt})`;
      }
      const costTag = (c.cost ?? 0) > 0 ? ` · **${choreCostLabel(c)}**` : "";
      return `- **${c.name}**: ${owner} (Giliran Beli${costTag})`;
    });
    const intro =
      s.chores.length >= 2
        ? `Berikut jadwal piket bergilir, tugas rutin, dan giliran beli kamar:\n${bullets.join("\n")}`
        : `Saat ini ${bullets[0].slice(2)}.`;
    return { state: pushMsg(s, "assistant", intro, { card: { type: "chores" } }), usedReceipt: false };
  }

  if (/sejarah|aktivitas|pengeluaran bulan ini|catatan bulan ini/.test(t)) {
    const entries = currentMonthExpenses(s.expenses, now);
    const total = monthTotal(s.expenses, now);
    if (entries.length === 0) {
      return {
        state: pushMsg(s, "assistant", "Belum ada catatan aktivitas maupun pengeluaran di bulan ini."),
        usedReceipt: false,
      };
    }
    const reply = `Bulan ini tercatat **${entries.length} aktivitas** dengan total pengeluaran kamar **${formatRp(total)}**.`;
    return { state: pushMsg(s, "assistant", reply, { card: { type: "sejarah" } }), usedReceipt: false };
  }

  if (/patungan|tagihan/.test(t) && !parseAmount(text)) {
    const bills = activePatunganBills(s.expenses);
    if (bills.length === 0) {
      return {
        state: pushMsg(
          s,
          "assistant",
          "Saat ini tidak ada tagihan patungan aktif. Jika ada biaya bersama seperti WiFi, aktifkan opsi **Jadikan Patungan** saat mencatat aktivitas.",
          { card: { type: "manual_cta" } },
        ),
        usedReceipt: false,
      };
    }
    const bullets = bills.map((b) => {
      const unpaid = unpaidShareCount(b);
      const status = unpaid === 0 ? "**Lunas**" : `${unpaid} belum bayar`;
      return `- **${b.title}**: **${formatRp(b.amount)}** (${status})`;
    });
    const reply =
      bills.length >= 2
        ? `Ada **${bills.length} patungan aktif** saat ini:\n${bullets.join("\n")}`
        : `Ada 1 patungan aktif saat ini: ${bullets[0].slice(2)}.`;
    return { state: pushMsg(s, "assistant", reply, { card: { type: "patungan" } }), usedReceipt: false };
  }

  if (/anggaran|budget/.test(t) && !parseAmount(text)) {
    const b = budgetSnapshot(s.expenses, s.room.budget, now);
    if (!s.room.budgetEnabled) {
      return {
        state: pushMsg(
          s,
          "assistant",
          `Fitur budget bulanan sedang dinonaktifkan untuk kamar ini. Total pengeluaran tercatat bulan ini sebesar **${formatRp(b.total)}**.`,
        ),
        usedReceipt: false,
      };
    }
    const rem = s.room.budget - b.total;
    const reply =
      s.room.budget <= 0
        ? `Total pengeluaran kamar bulan ini sebesar **${formatRp(b.total)}**. Batas budget bulanan belum diatur di **Pengaturan**.`
        : rem < 0
          ? `Pengeluaran bulan ini mencapai **${formatRp(b.total)}** (**${b.pct}%** · **Lewat ${formatRp(Math.abs(rem))}** dari **${formatRp(b.target)}**).`
          : b.status === "hampir"
            ? `Budget bulan ini sudah terpakai **${b.pct}%** (**Hampir penuh**). Sisa budget **${formatRp(rem)}** dari **${formatRp(b.target)}**.`
            : `Budget bulan ini masih **Aman** di **${b.pct}%**, sisa **${formatRp(rem)}** dari **${formatRp(b.target)}**.`;
    return {
      state: pushMsg(s, "assistant", reply, s.room.budget > 0 ? { card: { type: "budget", ...b } } : undefined),
      usedReceipt: false,
    };
  }

  const amt = parseAmount(text);
  if (amt) {
    if (s.room.requireTransactionProof && !validProofForPaid) {
      return {
        state: pushMsg(
          s,
          "assistant",
          "Kamar ini mewajibkan bukti transaksi yang valid untuk setiap pengeluaran. Lampirkan foto struk/QRIS lewat ikon klip di kolom chat lalu kirim ulang, atau gunakan tombol **Catat Aktivitas**.",
          { card: { type: "manual_cta" } },
        ),
        usedReceipt: false,
      };
    }

    const wantsPatungan = /\b(patungan|bagi rata|patung)\b/i.test(t);
    const title = titleCase(
      text
        .replace(amt.match, " ")
        .replace(/\b(beli|bayar|bayarin|catat|untuk|buat|tadi|rp|patungan|bagi|rata)\b/gi, " "),
    );
    const activeIds = s.members.filter((m) => !m.away).map((m) => m.id);
    if (!activeIds.includes(me.id)) activeIds.push(me.id);

    const state = logEntry(s, {
      title,
      category: guessCategory(text),
      amount: amt.amount,
      paidBy: me.id,
      activeMemberId: me.id,
      isPatungan: wantsPatungan,
      participants: wantsPatungan ? activeIds : undefined,
      receipt: receipt ?? undefined,
      proofImage: proofImage ?? undefined,
      ocrSummary,
    });
    return { state, usedReceipt: !!(receipt || proofImage) };
  }

  return {
    state: pushMsg(
      s,
      "assistant",
      proofImage || receipt
        ? "Foto bukti sudah siap di kolom chat. Ketik nama barang dan nominalnya, misalnya `Beli galon 20rb`."
        : "Saya belum menangkap maksud pesanmu. Coba ketik `Giliran hari ini`, `Lihat kalender`, `Sejarah bulan ini`, `Tukar jadwal`, atau catat langsung seperti `Beli galon 20rb`.",
    ),
    usedReceipt: false,
  };
}
