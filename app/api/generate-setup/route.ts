import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { DEFAULT_MONTHLY_BUDGET } from "@/lib/budget";
import { callGroqJson } from "@/lib/groq-client";
import { getActiveMembers, isMemberAway } from "@/lib/rotation";
import { verifyBearerUser } from "@/lib/serverAuth";
import {
  type GenerateSetupResponse,
  normalizeGeneratedTasks,
  parseRupiahValue,
  parseSetupPromptLocally,
} from "@/lib/setupParser";
import { normalizeRoomCode } from "@/lib/supabase";
import type { Chore, RoomType } from "@/lib/types";

export type { GenerateSetupResponse };

interface SetupMemberInput {
  id: string;
  name: string;
  away?: boolean;
  is_away?: boolean;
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
    const fallback = parseSetupPromptLocally(messages, members, lang);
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
    const fallback = parseSetupPromptLocally(messages, members, lang);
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
  const monthlyBudget = parsedBudget !== null && parsedBudget >= 0 ? parsedBudget : DEFAULT_MONTHLY_BUDGET;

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
