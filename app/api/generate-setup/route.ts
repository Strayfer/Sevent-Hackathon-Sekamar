import { NextResponse } from "next/server";
import { callGroqJson } from "@/lib/groq-client";
import { clampDays, getLocalDateStr } from "@/lib/rotation";
import { verifyBearerUser } from "@/lib/serverAuth";
import type { Category, Chore, ChoreMode, Member, RoomType } from "@/lib/types";

interface GeneratedTask {
  name: string;
  mode: ChoreMode;
  durationDays: number;
  intervalDays: number;
  cost: number;
  category: Category;
  rotationOrder: string[];
  currentAssigneeId: string;
  periodStartDate: string;
}

export interface GenerateSetupResponse {
  status: "ready" | "needs_clarification";
  question?: string;
  summary?: string;
  tasks?: GeneratedTask[];
  monthlyBudget?: number | null;
  requireProof?: boolean | null;
}

function rotateArray<T>(arr: T[], shift: number): T[] {
  if (arr.length === 0) return [];
  const offset = ((shift % arr.length) + arr.length) % arr.length;
  return [...arr.slice(offset), ...arr.slice(0, offset)];
}

/** Parses Rupiah numbers or Indonesian shorthand strings ("Rp 20.000", "20rb", "1,5jt") safely. */
function parseRupiahValue(raw: unknown): number | null {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw >= 0 ? Math.round(raw) : null;
  }
  if (typeof raw !== "string") return null;
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (/^(gratis|free|0|nol|tidak ada|tanpa)/i.test(s)) return 0;

  const jtMatch = s.match(/(\d+(?:[.,]\d+)?)\s*(?:jt|juta)/);
  if (jtMatch) {
    const n = parseFloat(jtMatch[1].replace(",", "."));
    return Number.isFinite(n) ? Math.round(n * 1_000_000) : null;
  }
  const rbMatch = s.match(/(\d+(?:[.,]\d+)?)\s*(?:rb|ribu|k)\b/);
  if (rbMatch) {
    const n = parseFloat(rbMatch[1].replace(",", "."));
    return Number.isFinite(n) ? Math.round(n * 1_000) : null;
  }
  const digits = s.replace(/[^0-9]/g, "");
  if (!digits) return null;
  const parsed = parseInt(digits, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Parses duration/interval numbers or Indonesian phrases ("1 mingu", "seminggu", "sebulan", "harian") safely. */
function parseDaysValue(raw: unknown, fallback: number): number {
  if (typeof raw === "number" && Number.isFinite(raw) && raw >= 1) {
    return clampDays(Math.round(raw), fallback);
  }
  if (typeof raw === "string") {
    const s = raw.trim().toLowerCase();
    if (!s) return fallback;
    if (/harian|tiap\s*hari|setiap\s*hari|daily/.test(s)) return 1;
    const weekMatch = s.match(/(\d+)?\s*(?:minggu|mingu|mgg|pekan|week)/);
    if (weekMatch) {
      const count = weekMatch[1] ? parseInt(weekMatch[1], 10) : 1;
      return clampDays(count * 7, 7);
    }
    if (/seminggu|semingu/.test(s)) return 7;
    const monthMatch = s.match(/(\d+)?\s*(?:bulan|bln|month)/);
    if (monthMatch) {
      const count = monthMatch[1] ? parseInt(monthMatch[1], 10) : 1;
      return clampDays(count * 30, 30);
    }
    if (/sebulan/.test(s)) return 30;
    const numMatch = s.match(/(\d+)/);
    if (numMatch) {
      return clampDays(parseInt(numMatch[1], 10), fallback);
    }
  }
  return fallback;
}

/** Maps any LLM mode synonym cleanly into Sekamar's exact ChoreMode enum. */
function normalizeMode(rawMode: unknown, name: string, cost: number): ChoreMode {
  const s = typeof rawMode === "string" ? rawMode.trim().toLowerCase() : "";
  if (s === "shift" || /piket|bergilir|rotasi|blok|mingguan/.test(s)) return "shift";
  if (s === "interval" || /rutin|berkala|jadwal|periodik/.test(s)) return "interval";
  if (s === "event" || /beli|bayar|patungan|tagihan|habis|belanja|pembelian/.test(s)) return "event";

  const n = name.toLowerCase();
  if (cost > 0 || /\b(beli|isi|galon|token|listrik|wifi|gas|sabun|detergen|tisu|bayar|tagihan)\b/.test(n)) {
    return "event";
  }
  if (/\b(kamar mandi|pel|sapu|bersih|cuci|jemur|lap)\b/.test(n)) {
    return "interval";
  }
  return "shift";
}

/** Maps category synonyms cleanly into Sekamar's exact Category enum. */
function normalizeCategory(rawCat: unknown, name: string, cost: number): Category {
  const s = typeof rawCat === "string" ? rawCat.trim().toLowerCase() : "";
  const combined = `${s} ${name.toLowerCase()}`;
  if (/air|galon|minum|pdam/.test(combined)) return "Air";
  if (/listrik|token|pln|wifi|internet|indihome|biznet/.test(combined)) return "Listrik";
  if (/pangan|makan|beras|gas|elpiji|lpg|dapur|sembako|minyak/.test(combined)) return "Pangan";
  if (/kebersihan|bersih|sapu|pel|sampah|sabun|detergen|tisu|kamar mandi|wc|toilet/.test(combined)) {
    return "Kebersihan";
  }
  return cost > 0 ? "Lainnya" : "Kebersihan";
}

/** Infers a realistic Indonesian kos default price only for clearly paid purchase items when price was omitted. */
function inferDefaultPaidCost(name: string, mode: ChoreMode): number {
  if (mode !== "event") return 0;
  const n = name.toLowerCase();
  if (/galon|air minum/.test(n)) return 20000;
  if (/token|listrik|pln/.test(n)) return 100000;
  if (/wifi|internet/.test(n)) return 150000;
  if (/gas|elpiji|lpg/.test(n)) return 22000;
  if (/sabun|detergen|tisu|pewangi|perlengkapan/.test(n)) return 25000;
  if (/beli|bayar|tagihan/.test(n)) return 25000;
  return 0;
}

/** Ensures every generated task has valid fields, member IDs, and fair staggering when not explicitly overridden. */
function normalizeGeneratedTasks(
  rawTasks: unknown[],
  members: Array<{ id: string; name: string; away?: boolean }>,
  userMentionedSpecificOrder: boolean,
): GeneratedTask[] {
  const todayStr = getLocalDateStr(new Date());
  const allIds = members.map((m) => m.id);
  const activeIds = members.filter((m) => !m.away).map((m) => m.id);
  const baseOrder = activeIds.length > 0 ? activeIds : allIds;
  const existingSet = new Set(allIds);
  const nameToId = new Map(members.map((m) => [m.name.trim().toLowerCase(), m.id]));

  const resolveMemberToken = (val: unknown): string | null => {
    if (typeof val !== "string") return null;
    const trimmed = val.trim();
    if (existingSet.has(trimmed)) return trimmed;
    const byName = nameToId.get(trimmed.toLowerCase());
    return byName ?? null;
  };

  const tasks: GeneratedTask[] = [];
  for (let idx = 0; idx < rawTasks.length; idx++) {
    const raw = rawTasks[idx];
    if (!raw || typeof raw !== "object") continue;
    const obj = raw as Record<string, unknown>;
    const rawName = obj.name ?? obj.title ?? obj.task ?? obj.nama;
    const name = typeof rawName === "string" ? rawName.trim() : "";
    if (!name) continue;

    const parsedCost = parseRupiahValue(obj.cost ?? obj.amount ?? obj.price ?? obj.nominal ?? obj.harga);
    const initialCost = parsedCost !== null && parsedCost > 0 ? parsedCost : 0;
    const mode = normalizeMode(obj.mode ?? obj.type ?? obj.jenis, name, initialCost);
    const cost = initialCost > 0 ? initialCost : inferDefaultPaidCost(name, mode);
    const category = normalizeCategory(obj.category ?? obj.kategori, name, cost);

    const durationDays = parseDaysValue(obj.durationDays ?? obj.duration ?? obj.durasi ?? obj.days, 7);
    const intervalDays = parseDaysValue(obj.intervalDays ?? obj.interval ?? obj.frekuensi ?? obj.everyDays ?? obj.days, 3);

    const rawOrderArr = Array.isArray(obj.rotationOrder)
      ? obj.rotationOrder
      : Array.isArray(obj.order)
        ? obj.order
        : Array.isArray(obj.members)
          ? obj.members
          : [];

    const deduped: string[] = [];
    const startOverride = resolveMemberToken(obj.currentAssigneeId ?? obj.assigneeId ?? obj.startMemberId);
    if (startOverride) deduped.push(startOverride);
    for (const token of rawOrderArr) {
      const id = resolveMemberToken(token);
      if (id && !deduped.includes(id)) deduped.push(id);
    }
    for (const id of allIds) {
      if (!deduped.includes(id)) deduped.push(id);
    }

    const staggeredBase = rotateArray(baseOrder, idx);
    for (const id of allIds) {
      if (!staggeredBase.includes(id)) staggeredBase.push(id);
    }

    const finalOrder = deduped.length > 0 && userMentionedSpecificOrder ? deduped : staggeredBase;
    const currentAssigneeId = finalOrder[0] ?? allIds[0] ?? "";

    tasks.push({
      name,
      mode,
      durationDays,
      intervalDays,
      cost,
      category,
      rotationOrder: finalOrder,
      currentAssigneeId,
      periodStartDate: todayStr,
    });
  }

  return tasks;
}

export async function POST(req: Request) {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    const authUser = await verifyBearerUser(req);
    if (!authUser) {
      return NextResponse.json({ error: "Autentikasi diperlukan." }, { status: 401 });
    }
  }

  let roomName = "";
  let roomType: RoomType = "Kost";
  let members: Array<{ id: string; name: string; away?: boolean }> = [];
  let currentTasks: Chore[] = [];
  let messages: Array<{ role: "user" | "assistant"; content: string }> = [];
  let lang: "id" | "en" = "id";

  try {
    const body = (await req.json()) as {
      roomName?: string;
      roomType?: RoomType;
      members?: Member[];
      currentTasks?: Chore[];
      messages?: Array<{ role: "user" | "assistant"; content: string }>;
      lang?: "id" | "en";
    };
    roomName = typeof body.roomName === "string" ? body.roomName : "";
    roomType = body.roomType ?? "Kost";
    members = Array.isArray(body.members)
      ? body.members.map((m) => ({ id: m.id, name: m.name, away: m.away }))
      : [];
    currentTasks = Array.isArray(body.currentTasks) ? body.currentTasks : [];
    messages = Array.isArray(body.messages) ? body.messages.slice(-8) : [];
    lang = body.lang === "en" ? "en" : "id";
  } catch {
    return NextResponse.json({ error: "Payload tidak valid" }, { status: 400 });
  }

  if (messages.length === 0) {
    return NextResponse.json({ error: "Deskripsikan rencana kamar terlebih dahulu." }, { status: 400 });
  }

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    console.error("[generate-setup] GROQ_API_KEY missing on server");
    return NextResponse.json({ error: "GROQ_API_KEY belum tersedia di server." }, { status: 503 });
  }

  const memberContext =
    members.length > 0
      ? members.map((m, i) => `${i + 1}. id="${m.id}" name="${m.name}"${m.away ? " (Sedang Pergi)" : ""}`).join("\n")
      : "(Belum ada penghuni)";

  const existingTaskContext =
    currentTasks.length > 0
      ? currentTasks.map((c) => `- ${c.name} (${c.mode}, Rp ${c.cost})`).join("\n")
      : "(Belum ada tugas)";

  const systemPrompt = `Kamu adalah perencana jadwal dan aturan kamar untuk aplikasi Sekamar (Indonesia).
Tugasmu mengubah deskripsi santai Admin kamar (termasuk typo, singkatan, atau detail implisit) menjadi daftar tugas JSON terstruktur yang langsung siap pakai.

PAHAMI BAHASA SANTAI, TYPO & IMPLIKASI KUAT:
- Pahami typo dan bahasa sehari-hari Indonesia seperti "mingu" = minggu (7 hari), "nge sapu" / "nyapu" = Sapu Lantai, "pel" = Pel Lantai, "kmr mandi" = Bersihkan Kamar Mandi, "token" = Token Listrik, "galon" = Isi Galon.
- "tiap hari selama 1 minggu rotasi" / "piket seminggu" / "gantian tiap minggu" -> mode "shift" (Piket Bergilir) dengan durationDays: 7.
- "tiap 3 hari", "seminggu sekali cuci kamar mandi", "rutin tiap 2 hari" -> mode "interval" (Tugas Rutin) dengan intervalDays sesuai jadwal (3, 7, 2).
- "beli galon", "token listrik", "wifi", "gas", "sabun", "tisu" -> mode "event" (Giliran Beli, berbayar).
  - JIKA Admin TIDAK menuliskan nominal Rupiah pastinya, JANGAN memblokir dengan pertanyaan! Langsung isi estimasi realistis kos Indonesia:
    - Galon / Air minum = 20000
    - Token Listrik = 100000
    - WiFi / Internet = 150000
    - Gas Elpiji = 22000
    - Sabun / Perlengkapan Kebersihan = 25000
  - Jelaskan secara singkat di "summary" bahwa nominal tersebut estimasi awal dan bisa langsung disesuaikan.
- "cuci kamar mandi", "sapu", "pel", "buang sampah", "piket dapur" -> tugas gratis (cost: 0). Jangan mengaktifkan requireProof kecuali Admin memang meminta wajib bukti foto/struk.

TIGA MODE TUGAS SEKAMAR (WAJIB PAKAI NAMA ENUM PERSIS INI):
1. "shift" (Piket Bergilir): piket berkelanjutan selama durationDays hari, otomatis pindah saat masa habis.
2. "interval" (Tugas Rutin): tugas rutin tiap intervalDays hari sekali, pindah giliran saat ditandai selesai.
3. "event" (Giliran Beli): pembelian/pembayaran saat habis atau jatuh tempo, pindah giliran saat ditandai selesai.

ATURAN PEMBAGIAN GILIRAN ADIL:
- Jika Admin TIDAK menyebut siapa yang mulai duluan, BAGIKAN GILIRAN AWAL SECARA MERATA/STAGGERED ke semua penghuni aktif (Tugas 1 mulai di penghuni #1, Tugas 2 di #2, Tugas 3 di #3, dst.).
- Gunakan PERSIS id penghuni dari daftar di bawah pada rotationOrder.
- Jika Admin menyebut nama penghuni tertentu untuk suatu tugas, tempatkan id penghuni itu di posisi pertama rotationOrder tugas tersebut.
- Jika Admin mengirim pesan lanjutan untuk mengubah hasil sebelumnya (misal: "galonnya 25rb, token 150rb"), perbarui seluruh daftar tasks sesuai revisi Admin sambil mempertahankan tugas lainnya.

ATURAN KLARIFIKASI:
- HANYA kembalikan status "needs_clarification" jika pesan Admin benar-benar kosong dari tugas yang bisa dikenali atau tidak bermakna sama sekali.
- Selama ada minimal 1 tugas yang dapat dikenali (meski ada typo atau tanpa harga/durasi pasti), LANGSUNG kembalikan status "ready" dengan daftar tasks lengkap!

GAYA BAHASA:
- ${
    lang === "en"
      ? "Reply in clean, natural English for `summary` and `question` (and clean English or user's task names for `tasks[].name`), while keeping IDR Rupiah integer numbers and exact JSON keys."
      : "Bahasa Indonesia bersih, natural, profesional (tanpa bahasa gaul)."
  }

KONTEKS KAMAR:
Kamar: ${roomName || "Kamar Baru"} (${roomType})
Daftar Penghuni:
${memberContext}

Tugas saat ini:
${existingTaskContext}

FORMAT OUTPUT JSON WAJIB (hanya 1 objek JSON valid):
Jika tidak ada tugas yang dikenali:
{
  "status": "needs_clarification",
  "question": "Satu pertanyaan singkat dalam bahasa Indonesia"
}

Jika siap diterapkan (mayoritas kasus):
{
  "status": "ready",
  "summary": "Ringkasan 1–2 kalimat menjelaskan daftar tugas, pembagian giliran adil, serta estimasi nominal jika ada.",
  "tasks": [
    {
      "name": "Sapu & Pel Lantai",
      "mode": "shift",
      "durationDays": 7,
      "intervalDays": 3,
      "cost": 0,
      "category": "Kebersihan",
      "rotationOrder": ["id-1", "id-2"]
    }
  ],
  "monthlyBudget": null,
  "requireProof": null
}
Catatan: "monthlyBudget" isi angka integer (0 jika Admin bilang tanpa batas budget, atau null jika tidak disebut); "requireProof" isi true/false hanya jika Admin menyebut aturan bukti foto/struk, selain itu null.`;

  const allUserText = messages
    .filter((m) => m.role === "user")
    .map((m) => m.content.toLowerCase())
    .join(" ");
  const userMentionedSpecificOrder = members.some((m) => allUserText.includes(m.name.toLowerCase()));

  const result = await callGroqJson({
    apiKey,
    tag: "generate-setup",
    maxCompletionTokens: 2048,
    temperature: 0.2,
    timeoutMs: 15000,
    messages: [{ role: "system", content: systemPrompt }, ...messages],
  });

  if (!result.ok || !result.parsed) {
    console.error("[generate-setup] All Groq models failed:", result.error);
    const isTimeout = result.status === 504;
    const isRateLimit = result.status === 429;
    return NextResponse.json(
      {
        error: isRateLimit
          ? "Layanan AI sedang sibuk (batas permintaan). Tunggu beberapa detik lalu klik Coba Lagi."
          : isTimeout
            ? "Koneksi ke AI memakan waktu terlalu lama. Klik Coba Lagi."
            : "AI sedang mengalami kendala memproses rencana kamar. Silakan klik Coba Lagi.",
      },
      { status: isTimeout ? 504 : 503 },
    );
  }

  const parsed = result.parsed;

  if (parsed.status === "needs_clarification" && typeof parsed.question === "string" && parsed.question.trim()) {
    const response: GenerateSetupResponse = {
      status: "needs_clarification",
      question: parsed.question.trim(),
    };
    return NextResponse.json(response);
  }

  const rawTasks = Array.isArray(parsed.tasks)
    ? parsed.tasks
    : Array.isArray(parsed.chores)
      ? parsed.chores
      : Array.isArray(parsed.items)
        ? parsed.items
        : [];
  const tasks = normalizeGeneratedTasks(rawTasks, members, userMentionedSpecificOrder);

  if (tasks.length === 0) {
    const response: GenerateSetupResponse = {
      status: "needs_clarification",
      question:
        "Tugas apa saja yang ingin diatur untuk kamar ini? Misalnya buang sampah, sapu lantai, cuci kamar mandi, atau beli galon.",
    };
    return NextResponse.json(response);
  }

  const rawBudget = parsed.monthlyBudget ?? parsed.budget;
  const parsedBudget = rawBudget === null || rawBudget === undefined ? null : parseRupiahValue(rawBudget);
  const monthlyBudget = parsedBudget !== null && parsedBudget >= 0 ? parsedBudget : 100000;

  const rawProof = parsed.requireProof ?? parsed.requireTransactionProof;
  const requireProof = typeof rawProof === "boolean" ? rawProof : null;

  const summary =
    typeof parsed.summary === "string" && parsed.summary.trim()
      ? parsed.summary.trim()
      : `Disiapkan ${tasks.length} tugas dengan pembagian giliran awal yang merata untuk penghuni kamar.`;

  const response: GenerateSetupResponse = {
    status: "ready",
    summary,
    tasks,
    monthlyBudget,
    requireProof,
  };
  return NextResponse.json(response);
}
