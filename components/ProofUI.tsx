"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, CircleAlert, ImageUp, Loader2, Trash2, X } from "lucide-react";
import { getCurrentAccessToken } from "@/lib/auth";
import { formatRp, isReceiptAmountMatch } from "@/lib/format";
import { type Lang, getLang, tr, useLang } from "@/lib/i18n";
import { compressReceiptImage } from "@/lib/image";
import { getSnapshot } from "@/lib/storage";
import type { VerifyReceiptResult } from "@/lib/types";

/** Format a local timestamp cleanly for proof lightbox transparency. */
export function formatProofTimestamp(ts: number | string, lang: Lang = getLang()): string {
  const d = new Date(ts);
  if (!Number.isFinite(d.getTime())) return "";
  const locale = lang === "en" ? "en-GB" : "id-ID";
  try {
    return new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
  } catch {
    return d.toLocaleString(locale);
  }
}

/** Client helper calling POST /api/verify-receipt (or client-side simulation in offline Demo Mode). */
export async function verifyReceiptWithApi(
  imageDataUrl: string,
  expectedTask?: string,
  expectedAmount?: number,
  isDemoMode?: boolean,
): Promise<VerifyReceiptResult> {
  const inDemo = isDemoMode ?? Boolean(getSnapshot()?.isDemo);
  if (inDemo) {
    await new Promise((resolve) => window.setTimeout(resolve, 420));
    const lang = getLang();
    const resolvedAmount = typeof expectedAmount === "number" && expectedAmount > 0 ? expectedAmount : 25000;
    const itemName = expectedTask?.trim() || tr(lang, "Pembelian Kamar", "Room Purchase");
    return {
      isValidReceipt: true,
      amount: resolvedAmount,
      merchant: tr(lang, "Merchant QRIS Demo (Offline)", "Demo QRIS Merchant (Offline)"),
      itemGuess: itemName,
      summary: tr(
        lang,
        `Struk terverifikasi (Mode Demo) · ${formatRp(resolvedAmount)}`,
        `Receipt verified (Demo Mode) · ${formatRp(resolvedAmount)}`,
      ),
      fallback: false,
    };
  }

  try {
    const token = await getCurrentAccessToken();
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch("/api/verify-receipt", {
      method: "POST",
      headers,
      body: JSON.stringify({ imageDataUrl, expectedTask, expectedAmount }),
    });
    if (!res.ok) {
      return {
        isValidReceipt: false,
        amount: null,
        summary: "Gambar tidak dapat diverifikasi saat ini. Coba unggah ulang foto struk/bukti QRIS yang lebih jelas.",
      };
    }
    return (await res.json()) as VerifyReceiptResult;
  } catch {
    return {
      isValidReceipt: false,
      amount: null,
      summary: "Koneksi terputus saat memverifikasi foto. Coba unggah ulang foto struknya.",
    };
  }
}

/** Full-view receipt/QRIS transparency lightbox rendered at z-[70] above all modals and accessible to ALL roommates. */
export function ProofLightbox({
  src,
  title,
  subtitle,
  amount,
  uploaderName,
  timestamp,
  aiStatus,
  onClose,
}: {
  src: string;
  title: string;
  subtitle?: string;
  amount?: number;
  uploaderName?: string;
  timestamp?: string;
  aiStatus?: string;
  onClose: () => void;
}) {
  const lang = useLang();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Bukti transaksi ${title}`}
    >
      <div className="absolute inset-0 bg-black/80 backdrop-blur-xs" onClick={onClose} />
      <div className="animate-rise relative z-10 flex max-h-[92dvh] w-full max-w-md flex-col gap-3">
        <div className="flex items-start justify-between gap-3 rounded-2xl border border-white/15 bg-black/75 px-4 py-3 text-white backdrop-blur-md">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="truncate text-[14px] font-semibold">{title}</p>
              {typeof amount === "number" && amount > 0 && (
                <span className="rp rounded-full bg-white/15 px-2 py-0.5 text-[11.5px] font-medium text-white">
                  {formatRp(amount)}
                </span>
              )}
            </div>
            {(uploaderName || timestamp) ? (
              <p className="mt-0.5 truncate text-[11.5px] text-white/75">
                {uploaderName ? tr(lang, `Diunggah oleh ${uploaderName}`, `Uploaded by ${uploaderName}`) : ""}
                {uploaderName && timestamp ? " · " : ""}
                {timestamp ?? ""}
              </p>
            ) : (
              subtitle && <p className="mt-0.5 truncate text-[11.5px] text-white/75">{subtitle}</p>
            )}
            {aiStatus && (
              <p className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                <CheckCircle2 size={11} />
                {tr(lang, "Terverifikasi AI", "AI Verified")} · {aiStatus}
              </p>
            )}
          </div>
          <button
            type="button"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/10 text-white transition-colors hover:bg-white/20"
            onClick={onClose}
            aria-label={tr(lang, "Tutup pratinjau bukti", "Close proof preview")}
          >
            <X size={16} />
          </button>
        </div>

        <div className="flex justify-center overflow-hidden rounded-2xl border border-white/15 bg-black/50">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={src}
            alt={`Bukti ${title}`}
            className="max-h-[70dvh] w-auto max-w-full bg-white object-contain"
          />
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Reusable compact receipt/proof uploader with JPEG compression (720px/0.65) + Groq Vision OCR (no Admin bypass). */
export function ProofUploader({
  value,
  required,
  expectedTask,
  expectedAmount,
  ocrResult = null,
  onChange,
  onOcrResult,
  onVerifyingChange,
  id = "proof-upload",
}: {
  value: string | null;
  required: boolean;
  expectedTask?: string;
  expectedAmount?: number;
  ocrResult?: VerifyReceiptResult | null;
  onChange: (dataUrl: string | null) => void;
  onOcrResult?: (res: VerifyReceiptResult | null) => void;
  onVerifyingChange?: (verifying: boolean) => void;
  id?: string;
}) {
  const lang = useLang();
  const [busy, setBusy] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [err, setErr] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  async function handleFile(file: File) {
    setBusy(true);
    setErr("");
    onOcrResult?.(null);
    try {
      const dataUrl = await compressReceiptImage(file);
      onChange(dataUrl);
      setBusy(false);

      setVerifying(true);
      onVerifyingChange?.(true);
      const ocr = await verifyReceiptWithApi(dataUrl, expectedTask, expectedAmount);
      onOcrResult?.(ocr);
    } catch {
      setErr("Foto tidak bisa diproses. Coba pilih gambar lain.");
    } finally {
      setBusy(false);
      setVerifying(false);
      onVerifyingChange?.(false);
    }
  }

  function handleClear() {
    onChange(null);
    onOcrResult?.(null);
    setErr("");
  }

  return (
    <div className="rounded-xl border border-line bg-surface2 p-3">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="text-xs font-medium text-muted">
          {tr(lang, "Bukti Foto / Struk", "Receipt / Proof Photo")}{" "}
          <span className={required ? "font-semibold text-warn" : "text-subtle"}>
            ({required ? tr(lang, "Wajib", "Required") : tr(lang, "Opsional", "Optional")})
          </span>
        </label>
        {value && (
          <button
            type="button"
            className="btn btn-ghost btn-sm h-6 px-2 text-[11.5px] text-bad hover:bg-bad-soft"
            onClick={handleClear}
          >
            <Trash2 size={12} />
            {tr(lang, "Hapus", "Remove")}
          </button>
        )}
      </div>

      <input
        ref={inputRef}
        id={id}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) void handleFile(f);
        }}
      />

      {value ? (
        <div className="mt-2.5 flex items-start gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={value}
            alt={tr(lang, "Pratinjau bukti transaksi", "Transaction proof preview")}
            className="h-14 w-14 shrink-0 rounded-lg border border-line bg-white object-cover"
          />
          <div className="min-w-0 flex-1">
            {verifying ? (
              <p className="flex items-center gap-1.5 text-[12px] font-medium text-accent">
                <Loader2 size={13} className="animate-spin shrink-0" />
                {tr(lang, "Memeriksa bukti dengan AI...", "Verifying proof with AI...")}
              </p>
            ) : ocrResult ? (
              ocrResult.fallback ? (
                <p className="text-[11.5px] text-muted">{ocrResult.summary}</p>
              ) : ocrResult.isValidReceipt ? (
                (() => {
                  const hasExpected = typeof expectedAmount === "number" && expectedAmount > 0;
                  const amountMatches = !hasExpected || isReceiptAmountMatch(ocrResult.amount, expectedAmount);
                  if (!amountMatches) {
                    return (
                      <p className="flex items-start gap-1.5 text-[11.5px] font-medium text-bad">
                        <CircleAlert size={13} className="mt-0.5 shrink-0" />
                        <span>
                          {ocrResult.amount != null
                            ? tr(
                                lang,
                                `Nominal bukti ${formatRp(ocrResult.amount)} tidak sesuai tugas ${formatRp(expectedAmount)}`,
                                `Receipt amount ${formatRp(ocrResult.amount)} does not match task ${formatRp(expectedAmount)}`,
                              )
                            : tr(
                                lang,
                                `Nominal bukti tidak terbaca — harus sesuai tugas ${formatRp(expectedAmount)}`,
                                `Receipt amount unreadable — must match task ${formatRp(expectedAmount)}`,
                              )}
                        </span>
                      </p>
                    );
                  }
                  return (
                    <div className="flex flex-col gap-1">
                      <span className="inline-flex w-fit items-center gap-1 rounded-full bg-ok-soft px-2 py-0.5 text-[11px] font-medium text-ok">
                        <CheckCircle2 size={12} />
                        {tr(lang, "Terverifikasi AI", "AI Verified")}
                        {ocrResult.amount ? ` · ${formatRp(ocrResult.amount)}` : ""}
                      </span>
                      {ocrResult.merchant && <p className="truncate text-[11px] text-subtle">{ocrResult.merchant}</p>}
                    </div>
                  );
                })()
              ) : (
                <p className="flex items-start gap-1.5 text-[11.5px] font-medium text-bad">
                  <CircleAlert size={13} className="mt-0.5 shrink-0" />
                  <span>{tr(lang, "Foto tidak terbaca sebagai struk / bukti QRIS", "Photo not recognized as a valid receipt / QRIS")}</span>
                </p>
              )
            ) : (
              <p className="text-[12.5px] font-medium text-fg">
                {tr(lang, "Foto bukti siap disimpan", "Receipt photo ready to save")}
              </p>
            )}

            <button
              type="button"
              className="mt-1.5 text-xs font-medium text-accent hover:underline"
              onClick={() => inputRef.current?.click()}
              disabled={busy || verifying}
            >
              {tr(lang, "Ganti foto", "Change photo")}
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="btn btn-secondary btn-sm mt-2.5 w-full justify-center py-2"
          disabled={busy}
          onClick={() => inputRef.current?.click()}
        >
          {busy ? <Loader2 size={14} className="animate-spin" /> : <ImageUp size={14} />}
          {busy
            ? tr(lang, "Memproses foto...", "Processing photo...")
            : tr(lang, "Pilih Foto Struk / QRIS", "Choose Receipt / QRIS Photo")}
        </button>
      )}

      {required && !value && (
        <p className="mt-2 flex items-center gap-1.5 text-[11.5px] text-warn">
          <CircleAlert size={13} className="shrink-0" />
          {tr(lang, "Wajib lampirkan foto struk / QRIS", "Receipt / QRIS photo required")}
        </p>
      )}

      {err && (
        <p className="mt-2 flex items-center gap-1.5 text-[11.5px] text-bad" role="alert">
          <CircleAlert size={13} className="shrink-0" />
          {err}
        </p>
      )}
    </div>
  );
}
