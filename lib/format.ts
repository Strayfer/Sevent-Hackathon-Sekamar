export function uid(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function formatRp(n: number): string {
  const sign = n < 0 ? "-" : "";
  const s = Math.round(Math.abs(n)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sign}Rp ${s}`;
}

export function parseRupiahInput(v: string): number {
  const digits = v.replace(/\D/g, "");
  return digits ? parseInt(digits, 10) : 0;
}

export function formatDate(ts: number): string {
  return new Date(ts).toLocaleDateString("id-ID", { day: "numeric", month: "short" });
}

export function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
}

export function initials(name: string): string {
  return name.trim().slice(0, 1).toUpperCase() || "?";
}

export function shortHash(h: string): string {
  return h.slice(0, 10);
}

/** Shared IDR tolerance window for OCR proof amount matching: max(Rp 1.000, round(2% of expected)). */
export function receiptAmountTolerance(expected: number): number {
  return Math.max(1000, Math.round(expected * 0.02));
}

/** True when `ocrAmount` is non-null and within tolerance of `expected` (when `expected > 0`). */
export function isReceiptAmountMatch(
  ocrAmount: number | null | undefined,
  expected: number | null | undefined,
): boolean {
  if (expected == null || expected <= 0) return true;
  return ocrAmount != null && Math.abs(ocrAmount - expected) <= receiptAmountTolerance(expected);
}

/** Bilingual mismatch copy shared across chat route, fallback assistant, and client guards. */
export function formatReceiptMismatchMsg(
  ocrAmount: number | null | undefined,
  expected: number,
  lang: "id" | "en",
): string {
  const got =
    ocrAmount != null
      ? formatRp(ocrAmount)
      : lang === "en"
        ? "unreadable"
        : "tidak terbaca";
  const exp = formatRp(expected);
  return lang === "en"
    ? `Receipt amount (${got}) does not match task (${exp}). Upload a proof with the matching amount.`
    : `Nominal bukti (${got}) tidak sesuai tugas (${exp}). Unggah bukti dengan nominal yang sesuai.`;
}
