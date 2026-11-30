import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { callGroqJson } from "@/lib/groq-client";
import {
  buildRoundRobinRotationOrder,
  clampDays,
  getActiveMembers,
  getLocalDateStr,
  isMemberAway,
} from "@/lib/rotation";
import { verifyBearerUser } from "@/lib/serverAuth";
import { normalizeRoomCode } from "@/lib/supabase";
import type { Category, Chore, ChoreMode, RoomType } from "@/lib/types";

interface SetupMemberInput {
  id: string;
  name: string;
  away?: boolean;
  is_away?: boolean;
}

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

/** Fetches live room members from Supabase (via caller JWT + RLS) and merges cleanly with client payload. */
async function fetchLiveRoomMembers(
  req: Request,
  roomCode: string,
  fallbackMembers: Array<{ id: string; name: string; away: boolean }>,
  clientStateVersion: number,
): Promise<Array<{ id: string; name: string; away: boolean }>> {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const normalizedCode = normalizeRoomCode(roomCode);
  const authHeader = req.headers.get("authorization") ?? "";
  const tokenMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = tokenMatch?.[1]?.trim();

  if (!supabaseUrl || !supabaseAnonKey || !normalizedCode || !token) {
    return fallbackMembers;
  }

  try {
    const client = createClient(supabaseUrl, supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data, error } = await client
      .from("rooms")
      .select("state")
      .eq("code", normalizedCode)
      .maybeSingle();
    if (error || !data?.state || typeof data.state !== "object") {
      return fallbackMembers;
    }
    const remote = data.state as { members?: SetupMemberInput[]; stateVersion?: number };
    const remoteMembers = Array.isArray(remote.members)
      ? remote.members
          .filter((m) => typeof m?.id === "string" && typeof m?.name === "string")
          .map((m) => ({ id: m.id, name: m.name, away: isMemberAway(m) }))
      : [];
    if (remoteMembers.length === 0) return fallbackMembers;

    const remoteVersion =
      typeof remote.stateVersion === "number" && Number.isFinite(remote.stateVersion) ? remote.stateVersion : 0;
    if (fallbackMembers.length === 0 || remoteVersion > clientStateVersion) {
      return remoteMembers;
    }

    const merged = [...fallbackMembers];
    for (const rm of remoteMembers) {
      if (!merged.some((m) => m.id === rm.id)) {
        merged.push(rm);
      }
    }
    return merged;
  } catch {
    return fallbackMembers;
  }
}

function titleCaseTask(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, " ");
  if (!cleaned) return "";
  return cleaned
    .split(" ")
    .map((w) => (w.length > 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/** Ensures every generated task has valid fields and ALWAYS enforces deterministic round-robin across active members. */
function normalizeGeneratedTasks(
  rawTasks: unknown[],
  members: Array<{ id: string; name: string; away: boolean }>,
): GeneratedTask[] {
  const todayStr = getLocalDateStr(new Date());
  const allIds = members.map((m) => m.id);
  const activeIds = getActiveMembers(members).map((m) => m.id);

  const tasks: GeneratedTask[] = [];
  for (const raw of rawTasks) {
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

    const rotationOrder = buildRoundRobinRotationOrder(activeIds, allIds, tasks.length);
    const currentAssigneeId = rotationOrder[0] ?? allIds[0] ?? "";

    tasks.push({
      name,
      mode,
      durationDays,
      intervalDays,
      cost,
      category,
      rotationOrder,
      currentAssigneeId,
      periodStartDate: todayStr,
    });
  }

  return tasks;
}

const KNOWN_TASK_RE =
  /\b(sampah|sapu|pel|kamar\s*mandi|wc|toilet|galon|air\s*minum|token|listrik|pln|wifi|internet|gas|elpiji|lpg|sabun|detergen|deterjen|tisu|dapur|cuci|lap|vakum|piket|bersih|beli|isi|bayar|tagihan|trash|sweep|mop|clean|water|electric)\b/i;

function splitSetupClauses(text: string): string[] {
  const primary = text
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const out: string[] = [];
  for (const part of primary) {
    const subParts = part.split(/\s+(?:dan|and|&)\s+/i);
    if (subParts.length <= 1) {
      out.push(part);
      continue;
    }
    let acc = subParts[0];
    for (let i = 1; i < subParts.length; i++) {
      const right = subParts[i];
      const leftHasMeta =
        /(?:rp\.?\s*\d|\d+\s*(?:rb|ribu|jt|juta|k|hari|minggu|mingu|pekan|bulan|day|week)|\bpiket\b|\btiap\b|\bsetiap\b)/i.test(
          acc,
        );
      const rightStartsNewTask =
        /(?:rp\.?\s*\d|\d+\s*(?:rb|ribu|jt|juta|k)\b|^(?:beli|isi|bayar|token|galon|gas|wifi|listrik|buang|cuci|bersih|piket)\b)/i.test(
          right.trim(),
        );
      const isCompoundVerb = /^\s*(?:sapu|cuci|bersih)$/i.test(acc.trim()) && /^\s*(?:pel|jemur|lap)\b/i.test(right.trim());
      if (!isCompoundVerb && (leftHasMeta || rightStartsNewTask)) {
        out.push(acc.trim());
        acc = right;
      } else {
        acc = `${acc} & ${right}`;
      }
    }
    if (acc.trim()) out.push(acc.trim());
  }
  return out;
}

/** Deterministic fallback parser used if Groq is unavailable/times out; applies identical round-robin assignment. */
function fallbackParseSetupPrompt(
  messages: Array<{ role: "user" | "assistant"; content: string }>,
  members: Array<{ id: string; name: string; away: boolean }>,
  lang: "id" | "en",
): GenerateSetupResponse | null {
  const userTexts = messages.filter((m) => m.role === "user").map((m) => m.content.trim()).filter(Boolean);
  if (userTexts.length === 0) return null;
  const fullText = userTexts.join(", ");

  let monthlyBudget = 100000;
  if (/\b(tanpa\s*batas(?:\s*(?:budget|anggaran))?|no\s*(?:budget\s*)?cap|unlimited)\b/i.test(fullText)) {
    monthlyBudget = 0;
  } else {
    const budgetMatch = fullText.match(
      /\b(?:budget|anggaran)(?:\s+bulanan)?\s*[:=]?\s*((?:rp\.?\s*)?\d+(?:[.,]\d+)?\s*(?:rb|ribu|jt|juta|k|\.\d{3})*)/i,
    );
    if (budgetMatch) {
      const parsed = parseRupiahValue(budgetMatch[1]);
      if (parsed !== null && parsed >= 0) monthlyBudget = parsed;
    }
  }

  let requireProof: boolean | null = null;
  if (/(?:bukti(?:\s*(?:transaksi|foto|struk))?\s*opsional|tanpa\s*bukti|tidak\s*wajib\s*bukti|proof\s*optional)/i.test(fullText)) {
    requireProof = false;
  } else if (/(?:wajib\s*bukti(?:\s*(?:transaksi|foto|struk))?|require\s*(?:transaction\s*)?proof)/i.test(fullText)) {
    requireProof = true;
  }

  const strippedForTasks = fullText
    .replace(/\b(?:tanpa\s*batas(?:\s*(?:budget|anggaran))?|no\s*(?:budget\s*)?cap|unlimited)\b/gi, "")
    .replace(
      /\b(?:budget|anggaran)(?:\s+bulanan)?\s*[:=]?\s*(?:rp\.?\s*)?\d+(?:[.,]\d+)?\s*(?:rb|ribu|jt|juta|k|\.\d{3})*/gi,
      "",
    )
    .replace(/(?:bukti(?:\s*(?:transaksi|foto|struk))?\s*opsional|tanpa\s*bukti|tidak\s*wajib\s*bukti|proof\s*optional)/gi, "")
    .replace(/(?:wajib\s*bukti(?:\s*(?:transaksi|foto|struk))?|require\s*(?:transaction\s*)?proof)/gi, "");

  const clauses = splitSetupClauses(strippedForTasks);
  const rawTasks: Array<Record<string, unknown>> = [];

  for (const clause of clauses) {
    const moneyMatch = clause.match(/(?:rp\.?\s*\d[\d.,]*(?:\s*(?:rb|ribu|jt|juta|k))?|\b\d+(?:[.,]\d+)?\s*(?:rb|ribu|jt|juta|k)\b)/i);
    const cost = moneyMatch ? (parseRupiahValue(moneyMatch[0]) ?? 0) : 0;

    const cadenceMatch = clause.match(
      /(?:(?:piket|bergilir|rotasi|shift|rutin|tiap|setiap|every)\s*)?(?:\d+\s*(?:hari|minggu|mingu|mgg|pekan|bulan|bln|day|days|week|weeks|month|months)|seminggu(?:\s*sekali)?|sebulan(?:\s*sekali)?|harian|daily)/i,
    );
    const hasShiftHint = /\b(piket|bergilir|rotasi|shift)\b/i.test(clause);
    const hasIntervalHint = /\b(tiap|setiap|rutin|berkala|every|daily|harian|sekali)\b/i.test(clause);
    const hasPurchaseHint = /\b(beli|isi|bayar|tagihan|galon|token|listrik|wifi|internet|gas|elpiji|lpg|sabun|detergen|tisu|buy|pay)\b/i.test(
      clause,
    );

    if (!KNOWN_TASK_RE.test(clause) && cost <= 0 && !hasShiftHint && !hasIntervalHint && !cadenceMatch) {
      continue;
    }

    let mode: ChoreMode | undefined;
    if (hasPurchaseHint || cost > 0) mode = "event";
    else if (hasShiftHint) mode = "shift";
    else if (hasIntervalHint || cadenceMatch) mode = "interval";

    const parsedDays = cadenceMatch ? parseDaysValue(cadenceMatch[0], mode === "shift" ? 7 : 3) : mode === "shift" ? 7 : 3;

    let cleanName = clause;
    if (moneyMatch) cleanName = cleanName.replace(moneyMatch[0], " ");
    if (cadenceMatch) cleanName = cleanName.replace(cadenceMatch[0], " ");
    cleanName = cleanName
      .replace(/\b(piket|bergilir|rotasi|rutin|tiap|setiap|selama|sekali|every|for|shift)\b/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!cleanName && hasShiftHint) cleanName = "Piket Kamar";
    if (cleanName.replace(/[^a-zA-Z]/g, "").length < 2) continue;

    rawTasks.push({
      name: titleCaseTask(cleanName),
      mode,
      durationDays: parsedDays,
      intervalDays: parsedDays,
      cost,
    });
  }

  const tasks = normalizeGeneratedTasks(rawTasks, members);
  if (tasks.length === 0) return null;

  return {
    status: "ready",
    summary:
      lang === "en"
        ? `Prepared ${tasks.length} tasks divided equally round-robin across active roommates.`
        : `Disiapkan ${tasks.length} tugas dengan pembagian giliran awal yang merata untuk seluruh penghuni aktif.`,
    tasks,
    monthlyBudget,
    requireProof,
  };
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



export async function POST(req: Request) {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    const authUser = await verifyBearerUser(req);
    if (!authUser) {
      return NextResponse.json({ error: "Autentikasi diperlukan." }, { status: 401 });
    }
  }

  let roomCode = "";
  let clientStateVersion = 0;
  let roomName = "";
  let roomType: RoomType = "Kost";
  let members: Array<{ id: string; name: string; away: boolean }> = [];
  let currentTasks: Chore[] = [];
  let messages: Array<{ role: "user" | "assistant"; content: string }> = [];
  let lang: "id" | "en" = "id";

  try {
    const body = (await req.json()) as {
      roomCode?: string;
      stateVersion?: number;
      roomName?: string;
      roomType?: RoomType;
      members?: SetupMemberInput[];
      currentTasks?: Chore[];
      messages?: Array<{ role: "user" | "assistant"; content: string }>;
      lang?: "id" | "en";
    };
    roomCode = typeof body.roomCode === "string" ? body.roomCode : "";
    clientStateVersion =
      typeof body.stateVersion === "number" && Number.isFinite(body.stateVersion) ? body.stateVersion : 0;
    roomName = typeof body.roomName === "string" ? body.roomName : "";
    roomType = body.roomType ?? "Kost";
    members = Array.isArray(body.members)
      ? body.members.map((m) => ({ id: m.id, name: m.name, away: isMemberAway(m) }))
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

  // Fetch authoritative room members (including live Sedang Pergi / is_away flags) when Supabase & roomCode exist
  members = await fetchLiveRoomMembers(req, roomCode, members, clientStateVersion);
  const activePool = getActiveMembers(members);

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    const fallback = fallbackParseSetupPrompt(messages, members, lang);
    if (fallback) {
      return NextResponse.json(fallback);
    }
    console.error("[generate-setup] GROQ_API_KEY missing on server");
    return NextResponse.json({ error: "GROQ_API_KEY belum tersedia di server." }, { status: 503 });
  }

  const memberContext =
    activePool.length > 0
      ? activePool
          .map((m, i) => `${i + 1}. id="${m.id}" name="${m.name}"${m.away ? " (Sedang Pergi - cadangan)" : ""}`)
          .join("\n")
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

ATURAN PEMBAGIAN GILIRAN ADIL (WAJIB & OTOMATIS):
- SELALU bagikan giliran awal tugas SECARA MERATA ROUND-ROBIN ke semua penghuni aktif (Tugas 1 mulai di penghuni #1, Tugas 2 di #2, Tugas 3 di #3, dst., berulang merata) apa pun isi prompt Admin!
- Gunakan PERSIS id penghuni dari daftar di bawah pada rotationOrder.
- Jika Admin mengirim pesan lanjutan untuk mengubah hasil sebelumnya (misal: "galonnya 25rb, token 150rb"), perbarui seluruh daftar tasks sesuai revisi Admin sambil mempertahankan tugas lainnya dan pembagian merata.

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

  const result = await callGroqJson({
    apiKey,
    tag: "generate-setup",
    maxCompletionTokens: 2048,
    temperature: 0.2,
    timeoutMs: 15000,
    messages: [{ role: "system", content: systemPrompt }, ...messages],
  });

  if (!result.ok || !result.parsed) {
    const fallback = fallbackParseSetupPrompt(messages, members, lang);
    if (fallback) {
      return NextResponse.json(fallback);
    }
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
  const tasks = normalizeGeneratedTasks(rawTasks, members);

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
