import { DEFAULT_MONTHLY_BUDGET } from "./budget";
import {
  buildRoundRobinRotationOrder,
  clampDays,
  getActiveMembers,
  getLocalDateStr,
} from "./rotation";
import type { Category, ChoreMode } from "./types";

export interface GeneratedTask {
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

/** Parses Rupiah numbers or Indonesian shorthand strings ("Rp 20.000", "20rb", "1,5jt") safely. */
export function parseRupiahValue(raw: unknown): number | null {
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
export function parseDaysValue(raw: unknown, fallback: number): number {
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
export function normalizeMode(rawMode: unknown, name: string, cost: number): ChoreMode {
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
export function normalizeCategory(rawCat: unknown, name: string, cost: number): Category {
  const s = typeof rawCat === "string" ? rawCat.trim().toLowerCase() : "";
  const combined = `${s} ${name.toLowerCase()}`;
  if (/air|galon|minum|pdam/.test(combined)) return "Air";
  if (/listrik|token|pln/.test(combined)) return "Listrik";
  if (/amenitas|fasilitas|wifi|internet|indihome|biznet|tisu|tissue|bohlam|lampu|baterai|stopkontak|kabel|hanger|gantungan|ember|gayung|keset|sprei|bantal|dispenser|kipas|setrika|amenities/.test(combined)) {
    return "Amenitas";
  }
  if (/pangan|makan|beras|gas|elpiji|lpg|dapur|sembako|minyak/.test(combined)) return "Pangan";
  if (/kebersihan|bersih|sapu|pel|sampah|sabun|detergen|deterjen|kamar mandi|wc|toilet/.test(combined)) {
    return "Kebersihan";
  }
  return cost > 0 ? "Lainnya" : "Kebersihan";
}

/** Infers a realistic Indonesian kos default price only for clearly paid purchase items when price was omitted. */
export function inferDefaultPaidCost(name: string, mode: ChoreMode): number {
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

function titleCaseTask(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, " ");
  if (!cleaned) return "";
  return cleaned
    .split(" ")
    .map((w) => (w.length > 0 ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/** Ensures every generated task has valid fields and ALWAYS enforces deterministic round-robin across active members. */
export function normalizeGeneratedTasks(
  rawTasks: unknown[],
  members: Array<{ id: string; name: string; away?: boolean; is_away?: boolean }>,
  nowDate: Date = new Date(),
): GeneratedTask[] {
  const todayStr = getLocalDateStr(nowDate);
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

/** Deterministic local setup parser (used offline in Demo Mode and as Groq fallback); applies identical round-robin assignment. */
export function parseSetupPromptLocally(
  messages: Array<{ role: "user" | "assistant"; content: string }>,
  members: Array<{ id: string; name: string; away?: boolean; is_away?: boolean }>,
  lang: "id" | "en",
  nowDate: Date = new Date(),
  defaultBudget: number = DEFAULT_MONTHLY_BUDGET,
): GenerateSetupResponse | null {
  const userTexts = messages.filter((m) => m.role === "user").map((m) => m.content.trim()).filter(Boolean);
  if (userTexts.length === 0) return null;
  const fullText = userTexts.join(", ");

  let monthlyBudget = defaultBudget;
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

  const tasks = normalizeGeneratedTasks(rawTasks, members, nowDate);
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
