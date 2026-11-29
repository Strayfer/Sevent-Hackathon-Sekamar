"use client";

import { useState } from "react";
import {
  BadgeCheck,
  Check,
  CircleAlert,
  Copy,
  Image as ImageIcon,
  ImageOff,
  ImageUp,
  Loader2,
  MessageCircle,
  PieChart,
  Plus,
  QrCode,
  Share2,
  Undo2,
} from "lucide-react";
import { Avatar, Modal, Toggle } from "./ui";
import { ProofLightbox, ProofUploader, formatProofTimestamp } from "./ProofUI";
import SwapTurnDropdown from "./SwapTurnDropdown";
import {
  cancelEntry,
  doneChore,
  logEntry,
  setPatunganSharePaid,
} from "@/lib/actions";
import { CATEGORIES, categoryTotals, monthTotal } from "@/lib/budget";
import { getEffectiveNow } from "@/lib/clock";
import {
  clampDays,
  formatSejarahDate,
  getEffectiveAssignee,
  getIntervalInfo,
  getShiftInfo,
  getSuccessionQueue,
} from "@/lib/rotation";
import { formatRp, parseRupiahInput, shortHash } from "@/lib/format";
import { tr, useLang } from "@/lib/i18n";
import { proofMeta } from "@/lib/image";
import { memberNameColorClass } from "@/lib/memberColors";
import { activePatunganBills, isBillFullyPaid } from "@/lib/patungan";
import {
  buildWhatsAppDeepLink,
  formatDailyBriefingWhatsApp,
  formatPatunganWhatsApp,
  formatSejarahWhatsApp,
  formatTaskReminderWhatsApp,
} from "@/lib/share";
import { updateState } from "@/lib/storage";
import type { AppState, Category, Chore, Expense, PatunganShare, VerifyReceiptResult } from "@/lib/types";

const nm = (s: AppState, id: string | null | undefined) =>
  s.members.find((m) => m.id === id)?.name ?? "Penghuni";

/** Compact confirmation modal for paid task completions — enforces proof for BOTH Admin and Roommates when required. */
export function ConfirmPaidChoreModal({
  state,
  chore,
  activeMemberId,
  memberRole,
  onClose,
}: {
  state: AppState;
  chore: Chore;
  activeMemberId: string | null;
  memberRole?: "admin" | "member";
  onClose: () => void;
}) {
  const [amount, setAmount] = useState(chore.cost ?? 0);
  const [proofImage, setProofImage] = useState<string | null>(null);
  const [ocrResult, setOcrResult] = useState<VerifyReceiptResult | null>(null);
  const [verifying, setVerifying] = useState(false);

  const isAdmin = memberRole ? memberRole === "admin" : !!activeMemberId && activeMemberId === state.adminMemberId;
  const requireTransactionProof = state.room.requireTransactionProof;
  const invalidReceipt = !!ocrResult && !ocrResult.isValidReceipt;
  const blockedByProof = verifying || (requireTransactionProof && (!proofImage || invalidReceipt));

  function handleOcrResult(res: VerifyReceiptResult | null) {
    setOcrResult(res);
    if (res?.isValidReceipt && typeof res.amount === "number" && res.amount > 0) {
      setAmount(res.amount);
    }
  }

  function confirm() {
    if (verifying) return;
    if (requireTransactionProof && (!proofImage || invalidReceipt)) return;
    const ocrSummary = ocrResult?.isValidReceipt && !ocrResult.fallback ? ocrResult.summary : undefined;
    updateState((s) =>
      doneChore(
        s,
        chore.id,
        activeMemberId,
        undefined,
        undefined,
        getEffectiveNow(isAdmin),
        amount,
        proofImage ?? undefined,
        ocrSummary,
      ),
    );
    onClose();
  }

  return (
    <Modal title={`Unggah Bukti · ${chore.name}`} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <p className="text-[13px] text-muted">
          Unggah foto struk/QRIS dan konfirmasi nominal sebelum dicatat ke Sejarah dan memutar giliran ke penghuni berikutnya.
        </p>

        <div>
          <label className="mb-1.5 block text-xs font-medium text-muted" htmlFor="paid-chore-amt">
            Nominal
          </label>
          <div className="input-group">
            <span className="rp shrink-0 select-none text-sm font-medium text-subtle">Rp</span>
            <input
              id="paid-chore-amt"
              inputMode="numeric"
              className="input-bare rp"
              value={amount ? formatRp(amount).replace("Rp ", "") : ""}
              onChange={(e) => setAmount(parseRupiahInput(e.target.value))}
              placeholder="0"
            />
          </div>
        </div>

        <ProofUploader
          id="paid-chore-proof"
          value={proofImage}
          required={requireTransactionProof}
          expectedTask={chore.name}
          expectedAmount={amount || chore.cost}
          ocrResult={ocrResult}
          onChange={setProofImage}
          onOcrResult={handleOcrResult}
          onVerifyingChange={setVerifying}
        />

        <div className="flex items-center justify-end gap-2 pt-1">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            Batal
          </button>
          <button type="button" className="btn btn-primary" disabled={blockedByProof} onClick={confirm}>
            <Check size={14} />
            Simpan &amp; Selesai
          </button>
        </div>
      </div>
    </Modal>
  );
}

/** Optional QRIS + Tandai Lunas modal for a single roommate's share on a standalone opt-in Patungan bill. */
export function PatunganPayModal({
  state,
  bill,
  share,
  onClose,
}: {
  state: AppState;
  bill: Expense;
  share: PatunganShare;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const payer = state.members.find((m) => m.id === bill.paidBy);
  const member = state.members.find((m) => m.id === share.memberId);
  const proofMode = state.room.requireProof;
  if (!payer || !member) return null;

  async function uploadProof(file: File) {
    setBusy(true);
    setErr("");
    try {
      const proof = await proofMeta(file);
      updateState((s) => setPatunganSharePaid(s, bill.id, share.memberId, true, proof));
      onClose();
    } catch {
      setErr("Bukti tidak bisa dibaca. Coba file lain.");
      setBusy(false);
    }
  }

  function markLunas() {
    updateState((s) => setPatunganSharePaid(s, bill.id, share.memberId, true));
    onClose();
  }

  return (
    <Modal title={payer.qris ? "QRIS Patungan" : "Bayar Patungan"} onClose={onClose}>
      <div className="flex flex-col items-center text-center">
        <p className="text-xs text-subtle">
          {bill.title} · Bagian {member.name} ke {payer.name}
        </p>
        <p className="rp mt-1 text-2xl font-semibold text-fg">{formatRp(share.amount)}</p>

        {payer.qris ? (
          <div className="mt-4 w-full max-w-[14rem] overflow-hidden rounded-2xl border border-line bg-white">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={payer.qris.image} alt={`QRIS ${payer.name}`} className="h-auto w-full" />
          </div>
        ) : (
          <p className="mt-4 flex w-full items-start gap-2 rounded-xl border border-line bg-surface2 px-3 py-2.5 text-left text-xs text-muted">
            <ImageOff size={16} className="mt-0.5 shrink-0" />
            {payer.name} belum menambahkan QRIS. Bayar secara transfer manual atau tunai, lalu tandai lunas di bawah.
          </p>
        )}
        <div className="mt-3 flex items-center gap-2">
          <Avatar name={payer.name} size={24} />
          <span className="text-[13.5px] font-medium text-fg">{payer.qris?.accountName ?? payer.name}</span>
          {payer.qris?.verified && <BadgeCheck size={15} className="text-ok" />}
        </div>
      </div>

      {err && (
        <p className="mt-3 flex items-center gap-2 text-sm text-bad" role="alert">
          <CircleAlert size={16} />
          {err}
        </p>
      )}

      <div className="mt-5 flex flex-col gap-2">
        {proofMode && (
          <label
            tabIndex={0}
            className={`btn btn-primary w-full cursor-pointer py-2.5 ${busy ? "pointer-events-none opacity-50" : ""}`}
          >
            {busy ? <Loader2 size={16} className="animate-spin" /> : <ImageUp size={16} />}
            Upload Bukti &amp; Tandai Lunas
            <input
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void uploadProof(f);
              }}
            />
          </label>
        )}
        <button
          type="button"
          className={`btn w-full py-2.5 ${proofMode ? "btn-secondary" : "btn-primary"}`}
          onClick={markLunas}
        >
          <BadgeCheck size={16} />
          Tandai Lunas
        </button>
        {proofMode && (
          <p className="text-center text-xs text-subtle">Hanya data bukti dan hash yang disimpan, bukan gambarnya.</p>
        )}
      </div>
    </Modal>
  );
}

/** Manual Expense / Belanja Modal: defaults to pay-on-your-own (isPatungan: false); includes dynamic Bukti Foto / Struk uploader. */
export function ManualModal({
  state,
  activeMemberId,
  onClose,
}: {
  state: AppState;
  activeMemberId: string | null;
  onClose: () => void;
}) {
  const lang = useLang();
  const isAdmin = !!activeMemberId && activeMemberId === state.adminMemberId;
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<Category>("Pangan");
  const [amount, setAmount] = useState(0);
  const [paidBy, setPaidBy] = useState(activeMemberId ?? state.members[0]?.id ?? "");
  const [isPatungan, setIsPatungan] = useState(false);
  const [parts, setParts] = useState<string[]>(state.members.filter((m) => !m.away).map((m) => m.id));
  const [proofImage, setProofImage] = useState<string | null>(null);
  const [ocrResult, setOcrResult] = useState<VerifyReceiptResult | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [err, setErr] = useState("");

  const effectivePaidBy = isAdmin ? paidBy : (activeMemberId ?? paidBy);
  const requireTransactionProof = state.room.requireTransactionProof;
  const invalidReceipt = !!ocrResult && !ocrResult.isValidReceipt;
  const blockedByProof = verifying || (requireTransactionProof && (!proofImage || invalidReceipt));

  function handleOcrResult(res: VerifyReceiptResult | null) {
    setOcrResult(res);
    if (res?.isValidReceipt && typeof res.amount === "number" && res.amount > 0) {
      setAmount(res.amount);
    }
    if (res?.isValidReceipt && !title.trim() && res.itemGuess) {
      setTitle(res.itemGuess);
    }
  }

  function submit() {
    if (verifying) return;
    if (requireTransactionProof && (!proofImage || invalidReceipt)) {
      setErr(
        invalidReceipt
          ? "Foto tidak terbaca sebagai struk / bukti QRIS. Unggah bukti yang valid."
          : "Wajib lampirkan foto struk / QRIS.",
      );
      return;
    }
    if (!title.trim()) return setErr("Isi nama pengeluaran.");
    if (amount < 100) return setErr("Isi nominal yang valid.");
    if (!effectivePaidBy) return setErr("Pilih siapa yang membayar.");
    if (isPatungan && parts.length < 2) return setErr("Pilih minimal dua penghuni untuk patungan.");
    const ocrSummary = ocrResult?.isValidReceipt && !ocrResult.fallback ? ocrResult.summary : undefined;
    updateState((s) =>
      logEntry(s, {
        title: title.trim(),
        category,
        amount,
        paidBy: effectivePaidBy,
        activeMemberId,
        isPatungan,
        participants: isPatungan ? parts : undefined,
        proofImage: proofImage ?? undefined,
        ocrSummary,
      }),
    );
    onClose();
  }

  return (
    <Modal title="Catat Aktivitas" onClose={onClose}>
      <div className="flex flex-col gap-4">
        <div>
          <label className="mb-1.5 block text-xs font-medium text-muted" htmlFor="mx-title">
            Nama belanja / pengeluaran
          </label>
          <input
            id="mx-title"
            className="input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Contoh: Isi Galon atau WiFi Bulanan"
          />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-muted" htmlFor="mx-cat">
              Kategori
            </label>
            <select
              id="mx-cat"
              className="input"
              value={category}
              onChange={(e) => setCategory(e.target.value as Category)}
            >
              {CATEGORIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-muted" htmlFor="mx-amt">
              Nominal
            </label>
            <div className="input-group">
              <span className="rp shrink-0 select-none text-sm font-medium text-subtle">Rp</span>
              <input
                id="mx-amt"
                inputMode="numeric"
                className="input-bare rp"
                value={amount ? formatRp(amount).replace("Rp ", "") : ""}
                onChange={(e) => setAmount(parseRupiahInput(e.target.value))}
                placeholder="0"
              />
            </div>
          </div>
        </div>
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <label className="block text-xs font-medium text-muted" htmlFor="mx-paid">
              Dibayar oleh
            </label>
            {!isAdmin && <span className="text-[11px] text-subtle">Terkunci ke akunmu</span>}
          </div>
          <select
            id="mx-paid"
            className={`input ${!isAdmin ? "cursor-not-allowed opacity-70" : ""}`}
            value={effectivePaidBy}
            disabled={!isAdmin}
            onChange={(e) => {
              if (!isAdmin) return;
              setPaidBy(e.target.value);
            }}
          >
            {state.members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </div>

        {/* Opt-in Patungan toggle */}
        <div className="rounded-xl border border-line bg-surface2 p-3">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[13.5px] font-medium text-fg">Jadikan Patungan (Bagi rata)</p>
              <p className="text-xs text-subtle">
                Opsional. Aktifkan hanya untuk tagihan bersama seperti WiFi.
              </p>
            </div>
            <Toggle
              checked={isPatungan}
              label="Jadikan Patungan (Bagi rata)"
              onChange={(v) => setIsPatungan(v)}
            />
          </div>

          {isPatungan && (
            <fieldset className="mt-3 border-t border-line pt-3">
              <legend className="mb-2 text-xs font-medium text-muted">Penghuni yang ikut patungan</legend>
              <div className="grid grid-cols-2 gap-2">
                {state.members.map((m) => {
                  const on = parts.includes(m.id);
                  return (
                    <label
                      key={m.id}
                      className={`flex cursor-pointer items-center gap-2 rounded-xl border px-2.5 py-1.5 text-[13px] ${
                        on ? "border-[var(--line-strong)] bg-accent-soft text-fg" : "border-line bg-surface text-muted"
                      }`}
                    >
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-[var(--accent)]"
                        checked={on}
                        onChange={() => setParts((p) => (on ? p.filter((x) => x !== m.id) : [...p, m.id]))}
                      />
                      <span className="truncate">{m.name}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          )}
        </div>

        {/* Bukti Foto / Struk uploader right above Simpan Catatan */}
        <ProofUploader
          id="mx-proof"
          value={proofImage}
          required={requireTransactionProof}
          expectedTask={title || undefined}
          expectedAmount={amount || undefined}
          ocrResult={ocrResult}
          onChange={setProofImage}
          onOcrResult={handleOcrResult}
          onVerifyingChange={setVerifying}
        />

        {err && (
          <p className="flex items-center gap-2 text-sm text-bad" role="alert">
            <CircleAlert size={16} />
            {err}
          </p>
        )}
        <button type="button" className="btn btn-primary w-full py-2.5" disabled={blockedByProof} onClick={submit}>
          {tr(lang, "Simpan Catatan", "Save Entry")}
        </button>
      </div>
    </Modal>
  );
}

/** Sejarah Modal: Monthly room spend + full activity log with proof thumbnails/lightbox, 1-click Batalkan undo & WA export. */
export function SejarahModal({
  state,
  activeMemberId,
  memberRole,
  isReadOnlyDemo = false,
  now,
  onClose,
  onOpenBudgetChart,
}: {
  state: AppState;
  activeMemberId: string | null;
  memberRole?: "admin" | "member";
  isReadOnlyDemo?: boolean;
  now: number;
  onClose: () => void;
  onOpenBudgetChart?: () => void;
}) {
  const lang = useLang();
  const [manual, setManual] = useState(false);
  const [copiedWa, setCopiedWa] = useState(false);
  const [lightbox, setLightbox] = useState<{
    src: string;
    title: string;
    amount?: number;
    uploaderName: string;
    timestamp: string;
    aiStatus?: string;
  } | null>(null);

  const isAdmin =
    !isReadOnlyDemo && (memberRole ? memberRole === "admin" : !!activeMemberId && activeMemberId === state.adminMemberId);
  const nowDate = new Date(now);
  const totalMonth = monthTotal(state.expenses, now);
  const catTotals = state.room.budgetEnabled ? categoryTotals(state.expenses, now) : null;
  const nonZeroCats = catTotals ? CATEGORIES.filter((cat) => catTotals[cat] > 0) : [];
  const history = [...state.expenses].reverse();

  async function copyForWa() {
    try {
      await navigator.clipboard.writeText(formatSejarahWhatsApp(state, now));
      setCopiedWa(true);
      window.setTimeout(() => setCopiedWa(false), 2200);
    } catch {
      // clipboard unavailable
    }
  }

  return (
    <>
      <Modal title={tr(lang, "Sejarah Kamar", "Room History")} onClose={onClose}>
        <div className="flex flex-col gap-4">
          {onOpenBudgetChart ? (
            <button
              type="button"
              onClick={onOpenBudgetChart}
              title="Buka Budget & Analytics"
              className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-line bg-surface2 px-3.5 py-3 text-left transition-colors hover:border-[var(--line-strong)] hover:bg-surface"
            >
              <div>
                <p className="flex items-center gap-1.5 text-xs text-subtle">
                  Total pengeluaran bulan ini
                  <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent">
                    <PieChart size={10} />
                    Budget &amp; Analytics
                  </span>
                </p>
                <p className="mt-0.5 text-xs text-muted">{history.filter((e) => !e.cancelled).length} catatan aktif</p>
              </div>
              <p className="rp text-base font-semibold text-fg">{formatRp(totalMonth)}</p>
            </button>
          ) : (
            <div className="flex items-center justify-between rounded-xl border border-line bg-surface2 px-3.5 py-3">
              <div>
                <p className="text-xs text-subtle">Total pengeluaran bulan ini</p>
                <p className="mt-0.5 text-xs text-muted">{history.filter((e) => !e.cancelled).length} catatan aktif</p>
              </div>
              <p className="rp text-base font-semibold text-fg">{formatRp(totalMonth)}</p>
            </div>
          )}

          {state.room.budgetEnabled && catTotals && nonZeroCats.length > 0 && (
            <div
              className="no-scrollbar -mt-1 flex gap-1.5 overflow-x-auto pb-0.5"
              aria-label="Pengeluaran bulan ini per kategori"
            >
              {nonZeroCats.map((cat) => (
                <span
                  key={cat}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-line bg-surface2 px-2.5 py-1 text-[11.5px] text-muted"
                >
                  <span>{cat}</span>
                  <span className="text-subtle">·</span>
                  <span className="rp font-medium text-fg">{formatRp(catTotals[cat])}</span>
                </span>
              ))}
            </div>
          )}

          <div className="max-h-80 overflow-y-auto">
            {history.length === 0 ? (
              <p className="py-6 text-center text-[13px] text-subtle">Belum ada catatan aktivitas.</p>
            ) : (
              <ul className="divide-y divide-[var(--line)]">
                {history.map((e) => {
                  const proofSrc = e.proofImageUrl ?? e.proofImage;
                  return (
                    <li key={e.id} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p
                            className={`truncate text-[13.5px] font-medium ${
                              e.cancelled ? "text-subtle line-through" : "text-fg"
                            }`}
                          >
                            {e.title}
                          </p>
                          {e.isPatungan && (
                            <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10.5px] font-medium text-accent">
                              Patungan
                            </span>
                          )}
                          {e.amount > 0 && !proofSrc && !e.cancelled && (
                            <span className="rounded-full bg-surface2 px-2 py-0.5 text-[10.5px] text-subtle">
                              Tanpa bukti
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-muted">
                          Oleh{" "}
                          <span
                            className={
                              memberNameColorClass(state.members, e.paidBy, "")
                                ? `font-medium ${memberNameColorClass(state.members, e.paidBy)}`
                                : undefined
                            }
                          >
                            {nm(state, e.paidBy)}
                          </span>{" "}
                          · {formatSejarahDate(e.createdAt, nowDate)} · {e.category}
                        </p>
                        {proofSrc ? (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              className="inline-flex items-center gap-2 rounded-lg border border-line bg-surface2 p-1 pr-2.5 text-[11.5px] font-medium text-accent transition-colors hover:bg-accent-soft"
                              onClick={() =>
                                setLightbox({
                                  src: proofSrc,
                                  title: e.title,
                                  amount: e.amount,
                                  uploaderName: nm(state, e.paidBy),
                                  timestamp: formatProofTimestamp(e.createdAt),
                                  aiStatus: e.ocrSummary,
                                })
                              }
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={proofSrc}
                                alt={`Bukti ${e.title}`}
                                className="h-7 w-7 rounded object-cover"
                              />
                              <ImageIcon size={12} />
                              Lihat Bukti
                            </button>
                            {e.ocrSummary && (
                              <span className="rounded-full bg-ok-soft px-2 py-0.5 text-[10.5px] font-medium text-ok">
                                Terverifikasi AI
                              </span>
                            )}
                          </div>
                        ) : (
                          e.receipt && (
                            <p className="mt-0.5 text-[11px] text-subtle">
                              Bukti <span className="rp">{shortHash(e.receipt.hash)}</span>
                            </p>
                          )
                        )}
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1.5">
                        <span
                          className={`rp text-[13px] font-medium ${
                            e.cancelled ? "text-subtle line-through" : "text-fg"
                          }`}
                        >
                          {e.amount > 0 ? formatRp(e.amount) : "Gratis"}
                        </span>
                        {e.cancelled ? (
                          <span className="text-[11px] text-subtle">Dibatalkan</span>
                        ) : !isReadOnlyDemo && (isAdmin || e.paidBy === activeMemberId) ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm h-6 px-2 text-[11px] text-bad hover:bg-bad-soft"
                            onClick={() => {
                              if (isReadOnlyDemo || (!isAdmin && e.paidBy !== activeMemberId)) return;
                              updateState((s) => cancelEntry(s, e.id, activeMemberId));
                            }}
                          >
                            <Undo2 size={11} />
                            Batalkan
                          </button>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            <button type="button" className="btn btn-ghost btn-sm -ml-1.5" onClick={() => void copyForWa()}>
              {copiedWa ? <Check size={14} className="text-ok" /> : <Share2 size={14} />}
              <span className={copiedWa ? "text-ok" : ""}>
                {copiedWa ? "Tersalin untuk WhatsApp" : "Salin untuk WhatsApp"}
              </span>
            </button>
            {!isReadOnlyDemo && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={state.members.length === 0}
                onClick={() => setManual(true)}
              >
                <Plus size={14} />
                Catat Aktivitas
              </button>
            )}
          </div>
        </div>
      </Modal>
      {manual && <ManualModal state={state} activeMemberId={activeMemberId} onClose={() => setManual(false)} />}
      {lightbox && (
        <ProofLightbox
          src={lightbox.src}
          title={lightbox.title}
          amount={lightbox.amount}
          uploaderName={lightbox.uploaderName}
          timestamp={lightbox.timestamp}
          aiStatus={lightbox.aiStatus}
          onClose={() => setLightbox(null)}
        />
      )}
    </>
  );
}

/** Standalone Opt-In Patungan Modal: per-bill checklist only (never cross-bill debt netting). */
export function PatunganModal({
  state,
  activeMemberId,
  isReadOnlyDemo = false,
  onClose,
}: {
  state: AppState;
  activeMemberId: string | null;
  isReadOnlyDemo?: boolean;
  onClose: () => void;
}) {
  const [paying, setPaying] = useState<{ bill: Expense; share: PatunganShare } | null>(null);
  const [manual, setManual] = useState(false);
  const [copiedWa, setCopiedWa] = useState(false);

  const bills = activePatunganBills(state.expenses).slice().reverse();
  const idx = (id: string) => Math.max(0, state.members.findIndex((m) => m.id === id));

  async function copyForWa() {
    try {
      await navigator.clipboard.writeText(formatPatunganWhatsApp(state));
      setCopiedWa(true);
      window.setTimeout(() => setCopiedWa(false), 2200);
    } catch {
      // clipboard unavailable
    }
  }

  return (
    <>
      <Modal title="Daftar Patungan" onClose={onClose}>
        <div className="flex flex-col gap-4">
          {bills.length === 0 ? (
            <p className="py-4 text-center text-[13.5px] text-subtle">
              Belum ada patungan aktif. Aktifkan &quot;Jadikan Patungan&quot; saat mencatat tagihan bersama seperti WiFi.
            </p>
          ) : (
            <div className="flex max-h-96 flex-col gap-4 overflow-y-auto">
              {bills.map((bill) => {
                const payer = state.members.find((m) => m.id === bill.paidBy);
                const shares = bill.shares ?? [];
                const paidCount = shares.filter((sh) => sh.paid).length;
                const full = isBillFullyPaid(bill);
                return (
                  <div key={bill.id} className="rounded-xl border border-line bg-surface2 p-3.5">
                    <div className="flex items-start justify-between gap-2 border-b border-line pb-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-[14px] font-semibold text-fg">{bill.title}</p>
                        <p className="mt-0.5 text-xs text-muted">
                          Dibayar {payer?.name ?? "Penghuni"} · {paidCount}/{shares.length} Lunas
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="rp text-[13.5px] font-semibold text-fg">{formatRp(bill.amount)}</p>
                        <span
                          className={`mt-0.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            full ? "bg-ok-soft text-ok" : "bg-warn-soft text-warn"
                          }`}
                        >
                          {full ? "Lunas" : "Berjalan"}
                        </span>
                      </div>
                    </div>

                    <ul className="mt-2 divide-y divide-[var(--line)]">
                      {shares.map((sh) => {
                        const isMe = sh.memberId === activeMemberId;
                        return (
                          <li key={sh.memberId} className="flex items-center justify-between gap-2 py-2 last:pb-0">
                            <div className="flex min-w-0 items-center gap-2">
                              <Avatar name={nm(state, sh.memberId)} index={idx(sh.memberId)} size={24} />
                              <div className="min-w-0">
                                <p className="truncate text-[13px] font-medium text-fg">
                                  <span className={memberNameColorClass(state.members, sh.memberId, "")}>
                                    {isMe ? `${nm(state, sh.memberId)} (kamu)` : nm(state, sh.memberId)}
                                  </span>
                                </p>
                                <p className="rp text-xs text-subtle">{formatRp(sh.amount)}</p>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-1.5">
                              {sh.paid ? (
                                <span className="rounded-full bg-ok-soft px-2 py-0.5 text-[11px] font-medium text-ok">
                                  Lunas
                                </span>
                              ) : (
                                <>
                                  <span className="hidden rounded-full bg-warn-soft px-2 py-0.5 text-[11px] font-medium text-warn sm:inline">
                                    Belum bayar
                                  </span>
                                  {!isReadOnlyDemo && payer?.qris && (
                                    <button
                                      type="button"
                                      className="btn btn-secondary btn-sm"
                                      onClick={() => setPaying({ bill, share: sh })}
                                      aria-label={`Lihat QRIS untuk ${nm(state, sh.memberId)}`}
                                    >
                                      <QrCode size={13} />
                                      QRIS
                                    </button>
                                  )}
                                  {!isReadOnlyDemo && (
                                    <button
                                      type="button"
                                      className="btn btn-primary btn-sm"
                                      onClick={() =>
                                        state.room.requireProof
                                          ? setPaying({ bill, share: sh })
                                          : updateState((s) => setPatunganSharePaid(s, bill.id, sh.memberId, true))
                                      }
                                    >
                                      Tandai Lunas
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
            <button type="button" className="btn btn-ghost btn-sm -ml-1.5" onClick={() => void copyForWa()}>
              {copiedWa ? <Check size={14} className="text-ok" /> : <Share2 size={14} />}
              <span className={copiedWa ? "text-ok" : ""}>
                {copiedWa ? "Tersalin untuk WhatsApp" : "Salin untuk WhatsApp"}
              </span>
            </button>
            {!isReadOnlyDemo && (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={state.members.length === 0}
                onClick={() => setManual(true)}
              >
                <Plus size={14} />
                Catat Aktivitas
              </button>
            )}
          </div>
        </div>
      </Modal>
      {paying && (
        <PatunganPayModal
          state={state}
          bill={paying.bill}
          share={paying.share}
          onClose={() => setPaying(null)}
        />
      )}
      {manual && <ManualModal state={state} activeMemberId={activeMemberId} onClose={() => setManual(false)} />}
    </>
  );
}

const WHITEBOARD_DAYS = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const WHITEBOARD_MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];

function formatWhiteboardDate(date: Date): string {
  return `${WHITEBOARD_DAYS[date.getDay()]}, ${date.getDate()} ${WHITEBOARD_MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

/** Giliran Hari Ini Modal: Minimal, scannable daily list with roommate picker SwapTurnDropdown */
export function ChoresModal({
  state,
  activeMemberId,
  memberRole,
  isReadOnlyDemo = false,
  now,
  onClose,
}: {
  state: AppState;
  activeMemberId: string | null;
  memberRole?: "admin" | "member";
  isReadOnlyDemo?: boolean;
  now: number;
  onClose: () => void;
}) {
  const lang = useLang();
  const [copiedWa, setCopiedWa] = useState(false);
  const [copiedTaskId, setCopiedTaskId] = useState<string | null>(null);
  const [confirmingChore, setConfirmingChore] = useState<Chore | null>(null);
  const nowDate = new Date(now);
  const isAdmin =
    !isReadOnlyDemo && (memberRole ? memberRole === "admin" : !!activeMemberId && activeMemberId === state.adminMemberId);
  const appOrigin = typeof window !== "undefined" ? window.location.origin : "";

  const dailySummaryText = formatDailyBriefingWhatsApp(state, now, appOrigin);
  const dailySummaryWaHref = buildWhatsAppDeepLink(dailySummaryText);

  async function copyForWa() {
    try {
      await navigator.clipboard.writeText(dailySummaryText);
      setCopiedWa(true);
      window.setTimeout(() => setCopiedWa(false), 2200);
    } catch {
      // clipboard unavailable
    }
  }

  async function copyTaskReminder(taskId: string, msg: string) {
    try {
      await navigator.clipboard.writeText(msg);
      setCopiedTaskId(taskId);
      window.setTimeout(() => setCopiedTaskId((cur) => (cur === taskId ? null : cur)), 1800);
    } catch {
      // clipboard unavailable
    }
  }

  return (
    <>
      <Modal
        title={tr(lang, "Giliran Hari Ini", "Today's Turns")}
        subtitle={formatWhiteboardDate(nowDate)}
        maxWidth="lg"
        onClose={onClose}
        footer={
          <div className="flex flex-wrap items-center justify-between gap-2">
            <a
              href={dailySummaryWaHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-emerald-600/30 bg-emerald-50 px-3 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-400 dark:hover:bg-emerald-500/20"
            >
              <MessageCircle size={13} />
              {tr(lang, "Kirim Ringkasan ke WA", "Send Summary to WA")}
            </a>
            <button
              type="button"
              className="btn btn-secondary btn-sm h-8 rounded-full px-3 text-xs"
              onClick={() => void copyForWa()}
            >
              {copiedWa ? <Check size={13} className="text-ok" /> : <Copy size={13} />}
              <span className={copiedWa ? "text-ok" : ""}>
                {copiedWa ? tr(lang, "Tersalin", "Copied") : tr(lang, "Salin Teks", "Copy Text")}
              </span>
            </button>
          </div>
        }
      >
        {state.chores.length === 0 ? (
          <p className="py-6 text-center text-[13.5px] text-subtle">
            Belum ada tugas yang diatur. Tambahkan lewat Pengaturan Kamar.
          </p>
        ) : (
          <ul className="divide-y divide-[var(--line)]">
            {state.chores.map((c, idx) => {
              const effId = getEffectiveAssignee(c, state.members, nowDate);
              const assignee = state.members.find((m) => m.id === effId) ?? null;
              const isMine = !!effId && effId === activeMemberId;
              const canAct = !isReadOnlyDemo && !!effId && (isAdmin || isMine);
              const hasCost = (c.cost ?? 0) > 0;

              const queue = getSuccessionQueue(c, state.members, nowDate);
              const nextName = queue.upcomingIds[0] ? nm(state, queue.upcomingIds[0]) : null;

              let dueTodayInterval = false;
              let schedulePart = "";
              let waDueStatus = "";

              if (c.mode === "shift") {
                const info = getShiftInfo(c, state.members, nowDate);
                schedulePart = info.daysRemaining === 1 ? "Hari terakhir" : `Sisa ${info.daysRemaining} hari`;
                waDueStatus = info.daysRemaining === 1 ? "hari terakhir" : `sisa ${info.daysRemaining} hari`;
              } else if (c.mode === "interval") {
                const info = getIntervalInfo(c, nowDate);
                dueTodayInterval = info.isDue;
                schedulePart = info.isDue
                  ? `Tiap ${clampDays(c.intervalDays, 1)} hari`
                  : `${info.daysUntilDue} hari lagi`;
                waDueStatus = info.isDue ? "jadwal hari ini" : `${info.daysUntilDue} hari lagi`;
              } else {
                schedulePart = "Giliran beli";
                waDueStatus = "giliran beli aktif";
              }

              const preferUp = idx >= state.chores.length - 2 && idx > 0;
              const waMessage = assignee
                ? formatTaskReminderWhatsApp({
                    roomName: state.room.name || "Sekamar",
                    assigneeName: assignee.name,
                    taskTitle: c.name,
                    amount: c.cost ?? 0,
                    dueStatus: waDueStatus,
                    origin: appOrigin,
                  })
                : "";
              const waHref = waMessage ? buildWhatsAppDeepLink(waMessage) : "";
              const isTaskCopied = copiedTaskId === c.id;

              return (
                <li
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3.5 first:pt-1 last:pb-1"
                >
                  <div className="min-w-0 flex-1 basis-44">
                    {/* Line 1: Task name + optional inline price + optional due indicator */}
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                      <span className="truncate text-[15px] font-medium text-fg">{c.name}</span>
                      {hasCost && <span className="rp text-xs text-muted">{formatRp(c.cost)}</span>}
                      {dueTodayInterval && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-warn">
                          <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                          Hari ini
                        </span>
                      )}
                    </div>

                    {/* Line 2: Clean single-line owner + status + next roommate */}
                    <p className="mt-0.5 truncate text-xs text-muted">
                      <span
                        className={
                          memberNameColorClass(state.members, effId, "")
                            ? `font-medium ${memberNameColorClass(state.members, effId)}`
                            : isMine
                              ? "font-medium text-accent"
                              : "text-muted"
                        }
                      >
                        {assignee ? (isMine ? "Kamu" : assignee.name) : "Belum ada penghuni"}
                      </span>
                      <span> · {schedulePart}</span>
                      {nextName && (
                        <span>
                          {" "}
                          · Berikutnya{" "}
                          <span
                            className={
                              memberNameColorClass(state.members, queue.upcomingIds[0], "")
                                ? `font-medium ${memberNameColorClass(state.members, queue.upcomingIds[0])}`
                                : undefined
                            }
                          >
                            {nextName}
                          </span>
                        </span>
                      )}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {assignee && waHref && (
                      <>
                        <a
                          href={waHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Kirim pengingat ke WhatsApp"
                          aria-label={`Kirim pengingat ${c.name} ke WhatsApp`}
                          className="inline-flex h-7 items-center gap-1.5 rounded-full border border-emerald-600/30 bg-emerald-50 px-2.5 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-400 dark:hover:bg-emerald-500/20"
                        >
                          <MessageCircle size={12} />
                          <span>{tr(lang, "Ingatkan WA", "Remind WA")}</span>
                        </a>
                        <button
                          type="button"
                          onClick={() => void copyTaskReminder(c.id, waMessage)}
                          title={isTaskCopied ? "Pengingat tersalin" : "Salin teks pengingat"}
                          aria-label={`Salin teks pengingat ${c.name}`}
                          className="btn btn-ghost btn-icon h-7 w-7 rounded-full text-subtle hover:bg-surface2 hover:text-fg"
                        >
                          {isTaskCopied ? <Check size={12} className="text-ok" /> : <Copy size={12} />}
                        </button>
                      </>
                    )}

                    {canAct && (
                      <>
                        {c.mode !== "shift" && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm h-7 rounded-full px-3 text-xs"
                            onClick={() =>
                              hasCost
                                ? setConfirmingChore(c)
                                : updateState((s) =>
                                    doneChore(s, c.id, activeMemberId, undefined, undefined, getEffectiveNow(isAdmin)),
                                  )
                            }
                          >
                            {hasCost ? <ImageUp size={12} /> : <Check size={12} />}
                            {hasCost ? tr(lang, "Unggah Bukti", "Upload Proof") : tr(lang, "Selesai", "Done")}
                          </button>
                        )}
                        <SwapTurnDropdown
                          chore={c}
                          state={state}
                          activeMemberId={activeMemberId}
                          isAdmin={isAdmin}
                          nowDate={nowDate}
                          preferUp={preferUp}
                          variant="ghost"
                        />
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Modal>
      {confirmingChore && (
        <ConfirmPaidChoreModal
          state={state}
          chore={confirmingChore}
          activeMemberId={activeMemberId}
          memberRole={memberRole}
          onClose={() => setConfirmingChore(null)}
        />
      )}
    </>
  );
}
