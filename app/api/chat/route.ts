import { NextResponse } from "next/server";
import { parseChatExpenseIntent } from "@/lib/assistant";
import { budgetSnapshot } from "@/lib/budget";
import { formatReceiptMismatchMsg, formatRp, isReceiptAmountMatch } from "@/lib/format";
import { callGroqJson } from "@/lib/groq-client";
import { verifyBearerUser } from "@/lib/serverAuth";
import {
  addLocalDays,
  choreStatusLabel,
  getDaysBetween,
  getEffectiveAssignee,
  getProjectedScheduleForDate,
  getSuccessionQueue,
  parseLocalDateStr,
} from "@/lib/rotation";
import type { Category, ChatAction, InlineChatCardType, RoomState, VerifyReceiptResult } from "@/lib/types";

const VALID_CATEGORIES = new Set<Category>(["Air", "Listrik", "Pangan", "Kebersihan", "Amenitas", "Lainnya"]);
const VALID_ACTION_TYPES = new Set<ChatAction["type"]>([
  "COMPLETE_TASK",
  "LOG_EXPENSE",
  "SWAP_TURN",
  "TOGGLE_AWAY",
  "OPEN_MODAL",
]);
const VALID_MODALS = new Set(["giliran", "sejarah", "kalender", "patungan", "catat", "pengaturan"]);
const VALID_INLINE_CARDS = new Set<InlineChatCardType>([
  "chores",
  "sejarah",
  "patungan",
  "budget",
  "budget_chart",
  "calendar_cta",
  "manual_cta",
  "responsibility",
]);
const MODAL_TO_CARD: Partial<Record<string, InlineChatCardType>> = {
  giliran: "chores",
  sejarah: "sejarah",
  patungan: "patungan",
  kalender: "calendar_cta",
  catat: "manual_cta",
};

const ID_DAYS_SHORT = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];
const ID_MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const MONTH_NAME_MAP: Record<string, number> = {
  jan: 1,
  januari: 1,
  feb: 2,
  februari: 2,
  mar: 3,
  maret: 3,
  apr: 4,
  april: 4,
  mei: 5,
  jun: 6,
  juni: 6,
  jul: 7,
  juli: 7,
  agu: 8,
  agustus: 8,
  sep: 9,
  september: 9,
  okt: 10,
  oktober: 10,
  nov: 11,
  november: 11,
  des: 12,
  desember: 12,
};

interface WibParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  dateStr: string; // YYYY-MM-DD
  timeStr: string; // HH:mm
}

function getWibParts(date: Date): WibParts {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(date);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
    const year = parseInt(get("year"), 10);
    const month = parseInt(get("month"), 10);
    const day = parseInt(get("day"), 10);
    return {
      year,
      month,
      day,
      dateStr: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`,
      timeStr: `${get("hour")}:${get("minute")}`,
    };
  } catch {
    const y = date.getFullYear();
    const m = date.getMonth() + 1;
    const d = date.getDate();
    return {
      year: y,
      month: m,
      day: d,
      dateStr: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
      timeStr: "00:00",
    };
  }
}

function daysInMonth(year: number, month1To12: number): number {
  return new Date(year, month1To12, 0).getDate();
}

function shortDateTag(dateStr: string): string {
  const d = parseLocalDateStr(dateStr);
  if (!d) return dateStr;
  return `${d.getDate()} ${ID_MONTHS_SHORT[d.getMonth()]} (${ID_DAYS_SHORT[d.getDay()]})`;
}

/** Extracts any valid date beyond 14 days explicitly mentioned in the user message so we can look it up deterministically. */
function findRequestedFutureDates(message: string, wib: WibParts): string[] {
  const found = new Set<string>();
  const re = /\b(\d{1,2})\s+(jan(?:uari)?|feb(?:ruari)?|mar(?:et)?|apr(?:il)?|mei|jun(?:i)?|jul(?:i)?|agu(?:stus)?|sep(?:tember)?|okt(?:ober)?|nov(?:ember)?|des(?:ember)?)\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(message)) !== null) {
    const day = parseInt(m[1], 10);
    const month = MONTH_NAME_MAP[m[2].toLowerCase()];
    if (!month) continue;
    const year = month < wib.month ? wib.year + 1 : wib.year;
    if (day < 1 || day > daysInMonth(year, month)) continue;
    const targetStr = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const diff = getDaysBetween(wib.dateStr, targetStr);
    if (diff >= 14 && diff <= 120) found.add(targetStr);
  }
  return Array.from(found);
}

function truncateHistoryText(text: string, maxLen = 200): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 3)}...` : clean;
}

/**
 * Ultra-compact deterministic WIB context snapshot (<450 prompt tokens on typical rooms).
 */
function buildCompactContext(
  roomState: RoomState,
  activeMemberId: string,
  userMessage: string,
  hasProofImage: boolean,
  ocrResult?: VerifyReceiptResult | null,
  nowOverride?: Date,
): string {
  const now = nowOverride ?? new Date();
  const wib = getWibParts(now);
  const wibToday = parseLocalDateStr(wib.dateStr) ?? now;
  const active = roomState.members.find((m) => m.id === activeMemberId) ?? roomState.members[0];
  const isAdmin = !!active && active.id === roomState.adminMemberId;
  const nm = (id: string | null | undefined) => roomState.members.find((m) => m.id === id)?.name ?? "-";

  const curMonthDays = daysInMonth(wib.year, wib.month);
  const nextYear = wib.month === 12 ? wib.year + 1 : wib.year;
  const nextMonth = wib.month === 12 ? 1 : wib.month + 1;
  const nextMonthDays = daysInMonth(nextYear, nextMonth);

  const yestStr = addLocalDays(wib.dateStr, -1);
  const tomStr = addLocalDays(wib.dateStr, 1);
  const lusaStr = addLocalDays(wib.dateStr, 2);

  // Compact 14-day schedule (ONLY dates with tasks) + any explicitly asked later date
  const scheduleDates: string[] = [];
  for (let i = 0; i < 14; i++) scheduleDates.push(addLocalDays(wib.dateStr, i));
  for (const extra of findRequestedFutureDates(userMessage, wib)) {
    if (!scheduleDates.includes(extra)) scheduleDates.push(extra);
  }
  scheduleDates.sort();

  const schedLines: string[] = [];
  for (const dStr of scheduleDates) {
    const items = getProjectedScheduleForDate(roomState.chores, roomState.members, dStr, wib.dateStr);
    if (items.length === 0) continue;
    const tag = dStr === wib.dateStr ? "[Hari ini]" : dStr === tomStr ? "[Besok]" : dStr === lusaStr ? "[Lusa]" : "";
    const list = items
      .map((it) => `${it.chore.name}(${nm(it.assigneeId)}${it.isHandoff ? ",ganti" : ""})`)
      .join(", ");
    schedLines.push(`${shortDateTag(dStr)}${tag ? " " + tag : ""}: ${list}`);
  }

  // Per-member monthly stats
  const monthPrefix = `${wib.year}-${String(wib.month).padStart(2, "0")}`;
  const activeEntries = roomState.expenses.filter((e) => !e.cancelled);
  const monthEntries = activeEntries.filter((e) =>
    getWibParts(new Date(e.createdAt)).dateStr.startsWith(monthPrefix),
  );

  const memberLines = roomState.members.map((m) => {
    const mMonth = monthEntries.filter((e) => e.paidBy === m.id);
    const spend = mMonth.reduce((s, e) => s + e.amount, 0);
    const turns = roomState.chores
      .filter((c) => getEffectiveAssignee(c, roomState.members, wibToday) === m.id)
      .map((c) => c.name);
    const flags = [m.id === roomState.adminMemberId ? "Admin" : "", m.away ? "Pergi" : ""].filter(Boolean).join(",");
    return `${m.name}(id=${m.id}${flags ? "," + flags : ""}): bln ini ${formatRp(spend)}/${mMonth.length}x, giliran=${turns.join("/") || "-"}`;
  });

  // Compact tasks
  const taskLines = roomState.chores.map((c) => {
    const effId = getEffectiveAssignee(c, roomState.members, wibToday);
    const nextId = getSuccessionQueue(c, roomState.members, wibToday).upcomingIds[0] ?? null;
    const costStr = c.cost > 0 ? formatRp(c.cost) : "Gratis";
    return `${c.name}(id=${c.id},${c.mode},${costStr}): ${nm(effId)}->${nm(nextId)} [${choreStatusLabel(c, roomState.members, wibToday)}]`;
  });

  // Last 5 history entries
  const logLines = activeEntries
    .slice(-5)
    .reverse()
    .map((e) => {
      const ew = getWibParts(new Date(e.createdAt));
      return `${shortDateTag(ew.dateStr)}: ${e.title} ${e.amount > 0 ? formatRp(e.amount) : "Gratis"} (${nm(e.paidBy)})`;
    });

  // Consumption / budget line (always active; cap optional)
  const b = budgetSnapshot(roomState.expenses, roomState.room.budget, now.getTime());
  const budgetLine =
    roomState.room.budget > 0
      ? (() => {
          const rem = roomState.room.budget - b.total;
          return `Konsumsi: ${formatRp(b.total)}/${formatRp(roomState.room.budget)} (${b.pct}%, ${rem >= 0 ? `sisa ${formatRp(rem)}` : `lewat ${formatRp(-rem)}`})`;
        })()
      : `Konsumsi: terpakai ${formatRp(b.total)} (Tanpa batas)`;

  const parts = [
    `WIB: ${shortDateTag(wib.dateStr)} ${wib.timeStr} | Kemarin:${shortDateTag(yestStr)} | Besok:${shortDateTag(tomStr)} | Lusa:${shortDateTag(lusaStr)}`,
    `Bulan: ${ID_MONTHS_SHORT[wib.month - 1]} ${wib.year}=${curMonthDays} hari, ${ID_MONTHS_SHORT[nextMonth - 1]} ${nextYear}=${nextMonthDays} hari`,
    `Kamar: ${roomState.room.name || "Sekamar"} | User: ${active?.name ?? "-"}(id=${active?.id ?? ""},${isAdmin ? "Admin" : "Penghuni"}) | BuktiWajib:${roomState.room.requireTransactionProof ? "YA(semua)" : "TIDAK"} | ${budgetLine}`,
    `Penghuni:\n${memberLines.join("\n") || "-"}`,
    `Tugas:\n${taskLines.join("\n") || "-"}`,
    `Jadwal 14 Hari:\n${schedLines.join("\n") || "Tidak ada jadwal"}`,
    `Sejarah:\n${logLines.join("\n") || "-"}`,
  ];

  if (hasProofImage) {
    parts.push(
      ocrResult
        ? `Foto: valid=${ocrResult.isValidReceipt}, nominal=${ocrResult.amount ?? "null"}, item="${ocrResult.itemGuess || ocrResult.merchant || ""}", ringkas="${ocrResult.summary}"`
        : "Foto: dilampirkan (tanpa OCR)",
    );
  }

  return parts.join("\n");
}

function sanitizeAction(raw: unknown): ChatAction | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const type = obj.type as ChatAction["type"];
  if (!VALID_ACTION_TYPES.has(type)) return null;

  const action: ChatAction = { type };
  if (typeof obj.taskId === "string" && obj.taskId.trim()) action.taskId = obj.taskId.trim();
  if (typeof obj.title === "string" && obj.title.trim()) action.title = obj.title.trim();
  if (typeof obj.amount === "number" && Number.isFinite(obj.amount) && obj.amount >= 0) {
    action.amount = Math.round(obj.amount);
  }
  if (typeof obj.category === "string" && VALID_CATEGORIES.has(obj.category as Category)) {
    action.category = obj.category as Category;
  }
  if (typeof obj.isPatungan === "boolean") {
    action.isPatungan = obj.isPatungan;
  }
  if (typeof obj.targetMemberId === "string" && obj.targetMemberId.trim()) {
    action.targetMemberId = obj.targetMemberId.trim();
  }
  if (typeof obj.isAway === "boolean") action.isAway = obj.isAway;
  if (typeof obj.modal === "string" && VALID_MODALS.has(obj.modal)) {
    action.modal = obj.modal as ChatAction["modal"];
  }
  return action;
}

function inferInlineCardFromMessage(message: string, roomState: RoomState): InlineChatCardType | null {
  const t = message.toLowerCase();
  if (/laporan|tanggung jawab|sdg|konsumsi bertanggung|responsibility/.test(t)) return "responsibility";
  if (/kalender|jadwal bulan ini|jadwal minggu|calendar/.test(t)) return "calendar_cta";
  if (/giliran|piket|jadwal|turn|roster/.test(t)) return "chores";
  if (/sejarah|riwayat|aktivitas|pengeluaran bulan ini|catatan bulan ini|history/.test(t)) {
    return roomState.expenses.some((e) => !e.cancelled) ? "sejarah" : null;
  }
  if (/patungan|tagihan|split bill/.test(t)) {
    return "patungan";
  }
  if (/grafik|chart|rincian pengeluaran|breakdown/.test(t)) {
    return "budget_chart";
  }
  if (/budget|anggaran/.test(t)) {
    return "budget";
  }
  return null;
}

export async function POST(req: Request) {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    const authUser = await verifyBearerUser(req);
    if (!authUser) {
      return NextResponse.json({ error: "Autentikasi diperlukan." }, { status: 401 });
    }
  }

  let message = "";
  let activeMemberId = "";
  let roomState: RoomState | null = null;
  let hasProofImage = false;
  let ocrResult: VerifyReceiptResult | null = null;
  let lang: "id" | "en" = "id";
  let clientNowMs: number | undefined;

  try {
    const body = (await req.json()) as {
      message?: string;
      activeMemberId?: string;
      roomState?: RoomState;
      hasProofImage?: boolean;
      ocrResult?: VerifyReceiptResult | null;
      lang?: "id" | "en";
      clientNowMs?: number;
    };
    message = typeof body.message === "string" ? body.message.trim() : "";
    activeMemberId = typeof body.activeMemberId === "string" ? body.activeMemberId : "";
    roomState = body.roomState ?? null;
    hasProofImage = Boolean(body.hasProofImage);
    ocrResult = body.ocrResult ?? null;
    lang = body.lang === "en" ? "en" : "id";
    if (
      typeof body.clientNowMs === "number" &&
      Number.isFinite(body.clientNowMs) &&
      Math.abs(body.clientNowMs - Date.now()) <= 3660 * 86_400_000
    ) {
      clientNowMs = body.clientNowMs;
    }
  } catch {
    return NextResponse.json({ error: "Payload tidak valid" }, { status: 400 });
  }

  if (!message || !roomState) {
    return NextResponse.json({ error: "Pesan atau state kamar kosong" }, { status: 400 });
  }

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    console.error("[chat] GROQ_API_KEY missing on server");
    return NextResponse.json(
      { error: "Konfigurasi AI di server belum siap. Hubungi pengelola kamar." },
      { status: 503 },
    );
  }

  // Honor clientNowMs strictly for the room's admin during demo time-travel
  const isRoomAdmin = !!activeMemberId && activeMemberId === roomState.adminMemberId;
  const effectiveNow = isRoomAdmin && clientNowMs !== undefined ? new Date(clientNowMs) : new Date();

  const langRule =
    lang === "en"
      ? "BAHASA BALASAN: Balas SELURUH teks `reply` dalam bahasa Inggris (English) yang bersih, ramah, dan profesional, sambil tetap mempertahankan nominal `Rp ...` dan nama kamar/tugas/penghuni persis dari KONTEKS."
      : "BAHASA BALASAN: Balas dalam bahasa Indonesia yang bersih, natural, dan cenderung profesional (tanpa gaul/robotik; hindari kata Piutang/Saldo/Impas/Terima/Riwayat).";

  const systemPrompt = `Kamu Sekamar, asisten koordinator kamar yang ramah, ringkas, dan profesional.
${langRule}

ATURAN KETAT:
- HANYA gunakan fakta dari KONTEKS di bawah. Jangan mengarang nama, jadwal, atau nominal.
- Jawab pertanyaan tanggal ("besok", "lusa", "tomorrow", "minggu depan", tanggal X) dari daftar Jadwal 14 Hari.
- Jika tanggal tidak ada di kalender (misal 31 Nov padahal Nov=30 hari), koreksi sopan dan sebutkan jadwal tanggal sekitar yang valid.
- Jika pengguna bertanya giliran/piket/jadwal/sejarah/patungan/budget/kalender, RINGKAS faktanya langsung di \`reply\` (sebutkan nama penghuni, tugas, status/sisa hari, atau angka nominal yang relevan) DAN sertakan field \`card\` yang sesuai agar kartu interaktif langsung tampil inline di chat.
- JANGAN PERNAH menyuruh pengguna memeriksa popup/halaman terpisah tanpa merangkum jawabannya di \`reply\`.
- Jika pengguna meminta menukar jadwal lewat chat, set action:null, card:"chores", dan arahkan menggunakan tombol **Tukar** di menu **Giliran Hari Ini** di bilah kiri agar tidak salah tukar.
- Jika di luar topik kamar/acak, jawab singkat sopan lalu arahkan kembali ke tugas/jadwal/budget kamar.
- Gunakan **tebal** pada kata kunci penting (**giliranmu**/**your turn**, **hari ini**/**today**, **besok**/**tomorrow**, nama tugas, **Rp ...**).

AKSI & KARTU INLINE:
- Mode shift berputar otomatis; JANGAN pakai COMPLETE_TASK untuk shift.
- Jika BuktiWajib=YA dan cost>0 tanpa foto valid: COMPLETE_TASK wajib minta unggah struk/QRIS (action:null); untuk LOG_EXPENSE, Admin boleh langsung catat tanpa foto sedangkan Non-Admin perlu unggah bukti dulu.
- Jika foto valid cocok dengan tugas berbayar aktif, pakai COMPLETE_TASK dengan taskId & amount OCR.
- Jika pengguna mencatat pengeluaran baru atau patungan baru (misal "patungan 150rb wifi", "patungan wifi 150rb", "beli galon 20rb"), pakai action LOG_EXPENSE (set isPatungan:true bila ada kata patungan/bagi rata/split) agar langsung tercatat — jangan hanya menampilkan card:"patungan".
- Non-Admin tidak boleh menyelesaikan tugas orang lain (set action:null).
- Field \`card\` (tampil inline di chat):
  * pertanyaan giliran/piket/jadwal -> card:"chores", action:null
  * pertanyaan sejarah/aktivitas/catatan pengeluaran -> card:"sejarah", action:null
  * pertanyaan status patungan/tagihan aktif -> card:"patungan", action:null
  * pertanyaan status budget/anggaran -> card:"budget", action:null
  * pertanyaan grafik/rincian/chart pengeluaran -> card:"budget_chart", action:null
  * pertanyaan kalender/jadwal mingguan -> card:"calendar_cta", action:null
  * catat pengeluaran manual/form patungan -> card:"manual_cta", action:null
  * pertanyaan laporan konsumsi bertanggung jawab / SDG-12 -> card:"responsibility", action:null
- DILARANG mengembalikan OPEN_MODAL untuk giliran, sejarah, patungan, budget, atau kalender.

Balas HANYA 1 JSON valid:
{"reply":"balasan","card":null|"chores"|"sejarah"|"patungan"|"budget"|"budget_chart"|"calendar_cta"|"manual_cta"|"responsibility","action":null|{"type":"COMPLETE_TASK"|"LOG_EXPENSE"|"TOGGLE_AWAY","taskId?":"id","title?":"judul","amount?":20000,"category?":"Air"|"Listrik"|"Pangan"|"Kebersihan"|"Amenitas"|"Lainnya","isPatungan?":true,"targetMemberId?":"id","isAway?":true}}`;

  // Pass only the last 4 short user/assistant turns (truncated to 200 chars each, no bulky metadata)
  const rawHistory = (roomState.chatMessages ?? []).filter(
    (m) => (m.senderType === "user" || m.senderType === "assistant") && m.content.trim(),
  );
  const lastMsg = rawHistory[rawHistory.length - 1];
  const historyWithoutCurrent =
    lastMsg && lastMsg.senderType === "user" && lastMsg.content.trim() === message
      ? rawHistory.slice(0, -1)
      : rawHistory;

  const recentHistory = historyWithoutCurrent.slice(-4).map((m) => {
    const snippet = truncateHistoryText(m.content, 200);
    return {
      role: m.senderType === "user" ? ("user" as const) : ("assistant" as const),
      content: m.senderType === "user" && m.senderName ? `${m.senderName}: ${snippet}` : snippet,
    };
  });

  const contextBlock = buildCompactContext(roomState, activeMemberId, message, hasProofImage, ocrResult, effectiveNow);

  const groqRes = await callGroqJson({
    apiKey,
    tag: "chat",
    maxCompletionTokens: 512,
    temperature: 0.25,
    timeoutMs: 15000,
    messages: [
      { role: "system", content: `${systemPrompt}\n\nKONTEKS:\n${contextBlock}` },
      ...recentHistory,
      { role: "user", content: message },
    ],
  });

  if (!groqRes.ok || !groqRes.parsed) {
    console.error("[chat] Groq failed:", groqRes.status, groqRes.error);
    return NextResponse.json(
      {
        error:
          groqRes.status === 429
            ? "Asisten AI sedang sibuk sebentar (batas antrean). Tunggu beberapa detik lalu kirim ulang ya."
            : "Asisten AI sedang mengalami kendala. Silakan kirim ulang pesanmu.",
      },
      { status: groqRes.status === 504 ? 504 : 503 },
    );
  }

  const parsed = groqRes.parsed;
  const replyText = typeof parsed.reply === "string" ? parsed.reply.trim() : "";
  if (!replyText) {
    console.error("[chat] Groq JSON missing non-empty reply field:", parsed);
    return NextResponse.json(
      { error: "Respons AI sempat terpotong. Silakan kirim ulang pesanmu." },
      { status: 502 },
    );
  }

  let cardType: InlineChatCardType | null =
    typeof parsed.card === "string" && VALID_INLINE_CARDS.has(parsed.card as InlineChatCardType)
      ? (parsed.card as InlineChatCardType)
      : null;

  let action = sanitizeAction(parsed.action);
  let finalReply = replyText;
  let prefillExpense: { title: string; amount: number; category: Category; isPatungan: boolean } | null = null;

  const explicitExpense = parseChatExpenseIntent(message, lang);
  const isChoreOrViewQuery =
    /(selesai|beres|done|finished|completed|tukar|swap|kalender|jadwal|giliran|laporan|budget|anggaran|grafik|chart|sejarah|history)/i.test(
      message,
    );

  if (
    (!action || action.type === "OPEN_MODAL") &&
    explicitExpense &&
    explicitExpense.amount >= 100 &&
    (explicitExpense.isPatungan || !isChoreOrViewQuery)
  ) {
    action = {
      type: "LOG_EXPENSE",
      title: explicitExpense.title,
      amount: explicitExpense.amount,
      category: explicitExpense.category,
      isPatungan: explicitExpense.isPatungan,
    };
    cardType = null;
  } else if (action?.type === "LOG_EXPENSE") {
    const patFromMsg = /\b(patungan|bagi rata|patung|split)\b/i.test(message);
    action = {
      ...action,
      isPatungan: action.isPatungan ?? (patFromMsg || undefined),
      title: action.title?.trim() || explicitExpense?.title,
      amount: action.amount && action.amount > 0 ? action.amount : explicitExpense?.amount,
      category: action.category ?? explicitExpense?.category,
    };
  }

  if (action?.type === "COMPLETE_TASK" && action.taskId) {
    const matchedTask = roomState.chores.find((c) => c.id === action?.taskId);
    if (matchedTask && matchedTask.mode !== "shift" && (matchedTask.cost ?? 0) > 0) {
      if (hasProofImage && ocrResult && (!ocrResult.isValidReceipt || !isReceiptAmountMatch(ocrResult.amount, matchedTask.cost))) {
        finalReply = !ocrResult.isValidReceipt
          ? lang === "en"
            ? "Photo not recognized as a valid receipt / QRIS."
            : "Foto tidak terbaca sebagai struk / bukti QRIS."
          : formatReceiptMismatchMsg(ocrResult.amount, matchedTask.cost, lang);
        action = null;
      } else {
        action = { ...action, amount: matchedTask.cost };
      }
    }
  }

  if (action?.type === "LOG_EXPENSE") {
    const expAmount =
      typeof action.amount === "number" && action.amount > 0 ? action.amount : (ocrResult?.amount ?? 0);
    const isPat = Boolean(action.isPatungan);
    if (
      expAmount > 0 &&
      roomState.room.requireTransactionProof &&
      !isRoomAdmin &&
      (!hasProofImage || ocrResult?.isValidReceipt === false)
    ) {
      prefillExpense = {
        title: action.title?.trim() || explicitExpense?.title || (isPat ? "Patungan" : "Pengeluaran"),
        amount: expAmount,
        category: action.category ?? explicitExpense?.category ?? "Lainnya",
        isPatungan: isPat,
      };
      finalReply = isPat
        ? lang === "en"
          ? "Upload a receipt/QRIS proof for this split bill first."
          : "Unggah bukti struk/QRIS untuk patungan ini dulu."
        : lang === "en"
          ? "Upload a receipt/QRIS proof for this expense first."
          : "Unggah bukti struk/QRIS untuk pengeluaran ini dulu.";
      action = null;
      cardType = null;
    }
  }

  // Never allow OPEN_MODAL for view intents; convert them cleanly to inline cards
  if (action?.type === "OPEN_MODAL") {
    const mapped = action.modal ? MODAL_TO_CARD[action.modal] : undefined;
    if (mapped) {
      cardType = cardType ?? mapped;
      action = null;
    } else if (action.modal !== "pengaturan") {
      action = null;
    }
  }

  if (!cardType && !action && !prefillExpense) {
    cardType = inferInlineCardFromMessage(message, roomState);
  }

  return NextResponse.json({
    reply: finalReply,
    card: cardType,
    action,
    prefillExpense,
  });
}
