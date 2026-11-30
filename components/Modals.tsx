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
  isWasteChoreName,
  logEntry,
  setPatunganSharePaid,
} from "@/lib/actions";
import { CATEGORIES, categoryTotals, monthTotal } from "@/lib/budget";
import { getEffectiveNow } from "@/lib/clock";
import {
  clampDays,
  formatLongIndoDate,
  formatSejarahDate,
  getEffectiveAssignee,
  getIntervalInfo,
  getLocalDateStr,
  getShiftInfo,
  getSuccessionQueue,
} from "@/lib/rotation";
import { formatRp, isReceiptAmountMatch, parseRupiahInput, shortHash } from "@/lib/format";
import { categoryLabel, tr, useLang } from "@/lib/i18n";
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

const nm = (s: AppState, id: string | null | undefined, fallback = "Penghuni") =>
  s.members.find((m) => m.id === id)?.name ?? fallback;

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
  const lang = useLang();
  const expectedAmount = chore.cost ?? 0;
  const [proofImage, setProofImage] = useState<string | null>(null);
  const [ocrResult, setOcrResult] = useState<VerifyReceiptResult | null>(null);
  const [verifying, setVerifying] = useState(false);

  const isAdmin = memberRole ? memberRole === "admin" : !!activeMemberId && activeMemberId === state.adminMemberId;
  const invalidReceipt = !!ocrResult && !ocrResult.isValidReceipt;
  const amountMismatch =
    expectedAmount > 0 && (!ocrResult?.isValidReceipt || !isReceiptAmountMatch(ocrResult.amount, expectedAmount));
  const blockedByProof = verifying || !proofImage || invalidReceipt || amountMismatch;

  function confirm() {
    if (blockedByProof) return;
    const ocrSummary = ocrResult?.isValidReceipt && !ocrResult.fallback ? ocrResult.summary : undefined;
    updateState((s) =>
      doneChore(
        s,
        chore.id,
        activeMemberId,
        undefined,
        undefined,
        getEffectiveNow(isAdmin),
        expectedAmount,
        proofImage ?? undefined,
        ocrSummary,
        undefined,
        lang,
      ),
    );
    onClose();
  }

  return (
    <Modal title={`${tr(lang, "Unggah Bukti", "Upload Proof")} · ${chore.name}`} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <p className="text-[13px] text-muted">
          {tr(
            lang,
            "Unggah foto struk/QRIS sesuai nominal tugas sebelum dicatat ke Sejarah dan memutar giliran ke penghuni berikutnya.",
            "Upload a matching receipt/QRIS photo before recording to History and rotating to the next roommate.",
          )}
        </p>

        <div>
          <label className="mb-1.5 block text-xs font-medium text-muted" htmlFor="paid-chore-amt">
            {tr(lang, "Nominal", "Amount")}
          </label>
          <div className="input-group opacity-75">
            <span className="rp shrink-0 select-none text-sm font-medium text-subtle">Rp</span>
            <input
              id="paid-chore-amt"
              readOnly
              aria-readonly="true"
              className="input-bare rp cursor-not-allowed"
              value={expectedAmount ? formatRp(expectedAmount).replace("Rp ", "") : "0"}
            />
          </div>
        </div>

        <ProofUploader
          id="paid-chore-proof"
          value={proofImage}
          required={true}
          expectedTask={chore.name}
          expectedAmount={expectedAmount}
          ocrResult={ocrResult}
          onChange={setProofImage}
          onOcrResult={setOcrResult}
          onVerifyingChange={setVerifying}
        />

        <div className="flex items-center justify-end gap-2 pt-1">
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {tr(lang, "Batal", "Cancel")}
          </button>
          <button type="button" className="btn btn-primary" disabled={blockedByProof} onClick={confirm}>
            <Check size={14} />
            {tr(lang, "Simpan & Selesai", "Save & Complete")}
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
  const lang = useLang();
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
      updateState((s) => setPatunganSharePaid(s, bill.id, share.memberId, true, proof, lang));
      onClose();
    } catch {
      setErr(tr(lang, "Bukti tidak bisa dibaca. Coba file lain.", "Could not read proof. Try another file."));
      setBusy(false);
    }
  }

  function markLunas() {
    updateState((s) => setPatunganSharePaid(s, bill.id, share.memberId, true, undefined, lang));
    onClose();
  }

  return (
    <Modal
      title={payer.qris ? tr(lang, "QRIS Patungan", "Split Bill QRIS") : tr(lang, "Bayar Patungan", "Pay Split Bill")}
      onClose={onClose}
    >
      <div className="flex flex-col items-center text-center">
        <p className="text-xs text-subtle">
          {bill.title} · {tr(lang, `Bagian ${member.name} ke ${payer.name}`, `${member.name}'s share to ${payer.name}`)}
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
            {tr(
              lang,
              `${payer.name} belum menambahkan QRIS. Bayar secara transfer manual atau tunai, lalu tandai lunas di bawah.`,
              `${payer.name} hasn't added a QRIS yet. Pay by manual transfer or cash, then mark paid below.`,
            )}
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
            {tr(lang, "Upload Bukti & Tandai Lunas", "Upload Proof & Mark Paid")}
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
          {tr(lang, "Tandai Lunas", "Mark Paid")}
        </button>
        {proofMode && (
          <p className="text-center text-xs text-subtle">
            {tr(lang, "Hanya data bukti dan hash yang disimpan, bukan gambarnya.", "Only proof metadata and hash are stored, not the image.")}
          </p>
        )}
      </div>
    </Modal>
  );
}

export interface ManualModalPrefill {
  title?: string;
  amount?: number;
  category?: Category;
  isPatungan?: boolean;
}

/** Manual Expense / Belanja Modal: defaults to pay-on-your-own (isPatungan: false); non-admin proof required when room requires proof, admin may skip. */
export function ManualModal({
  state,
  activeMemberId,
  memberRole,
  prefill,
  onClose,
}: {
  state: AppState;
  activeMemberId: string | null;
  memberRole?: "admin" | "member";
  prefill?: ManualModalPrefill | null;
  onClose: () => void;
}) {
  const lang = useLang();
  const isAdmin = memberRole ? memberRole === "admin" : !!activeMemberId && activeMemberId === state.adminMemberId;
  const [title, setTitle] = useState(prefill?.title ?? "");
  const [category, setCategory] = useState<Category>(prefill?.category ?? "Pangan");
  const [amount, setAmount] = useState(prefill?.amount ?? 0);
  const [paidBy, setPaidBy] = useState(activeMemberId ?? state.members[0]?.id ?? "");
  const [isPatungan, setIsPatungan] = useState(Boolean(prefill?.isPatungan));
  const [parts, setParts] = useState<string[]>(state.members.filter((m) => !m.away).map((m) => m.id));
  const [proofImage, setProofImage] = useState<string | null>(null);
  const [ocrResult, setOcrResult] = useState<VerifyReceiptResult | null>(null);
  const [verifying, setVerifying] = useState(false);
  const [err, setErr] = useState("");

  const effectivePaidBy = isAdmin ? paidBy : (activeMemberId ?? paidBy);
  const requireProofForUser = state.room.requireTransactionProof && !isAdmin;
  const invalidReceipt = !!ocrResult && !ocrResult.isValidReceipt;
  const amountMismatch =
    !!proofImage && amount > 0 && !!ocrResult && (!ocrResult.isValidReceipt || !isReceiptAmountMatch(ocrResult.amount, amount));
  const blockedByProof =
    verifying || (requireProofForUser && (!proofImage || invalidReceipt)) || amountMismatch;

  function handleOcrResult(res: VerifyReceiptResult | null) {
    setOcrResult(res);
    if (res?.isValidReceipt && amount <= 0 && typeof res.amount === "number" && res.amount > 0) {
      setAmount(res.amount);
    }
    if (res?.isValidReceipt && !title.trim() && res.itemGuess) {
      setTitle(res.itemGuess);
    }
  }

  function submit() {
    if (verifying) return;
    if (requireProofForUser && (!proofImage || invalidReceipt)) {
      setErr(
        invalidReceipt
          ? tr(lang, "Foto tidak terbaca sebagai struk / bukti QRIS. Unggah bukti yang valid.", "Photo not recognized as a valid receipt / QRIS. Upload a valid proof.")
          : tr(lang, "Wajib lampirkan foto struk / QRIS.", "Receipt / QRIS photo is required."),
      );
      return;
    }
    if (amountMismatch) {
      setErr(
        ocrResult?.amount != null
          ? tr(
              lang,
              `Nominal bukti ${formatRp(ocrResult.amount)} tidak sesuai tugas ${formatRp(amount)}`,
              `Receipt amount ${formatRp(ocrResult.amount)} does not match task ${formatRp(amount)}`,
            )
          : tr(
              lang,
              `Nominal bukti tidak terbaca — harus sesuai ${formatRp(amount)}`,
              `Receipt amount unreadable — must match ${formatRp(amount)}`,
            ),
      );
      return;
    }
    if (!title.trim()) return setErr(tr(lang, "Isi nama pengeluaran.", "Enter an expense title."));
    if (amount < 100) return setErr(tr(lang, "Isi nominal yang valid.", "Enter a valid amount."));
    if (!effectivePaidBy) return setErr(tr(lang, "Pilih siapa yang membayar.", "Select who paid."));
    if (isPatungan && parts.length < 2) {
      return setErr(tr(lang, "Pilih minimal dua penghuni untuk patungan.", "Select at least two roommates to split."));
    }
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
        lang,
      }),
    );
    onClose();
  }

  return (
    <Modal title={tr(lang, "Catat Aktivitas", "Log Activity")} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <div>
          <label className="mb-1.5 block text-xs font-medium text-muted" htmlFor="mx-title">
            {tr(lang, "Nama belanja / pengeluaran", "Purchase / expense title")}
          </label>
          <input
            id="mx-title"
            className="input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={tr(lang, "Contoh: Isi Galon atau WiFi Bulanan", "e.g., Water Refill or Monthly WiFi")}
          />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-muted" htmlFor="mx-cat">
              {tr(lang, "Kategori", "Category")}
            </label>
            <select
              id="mx-cat"
              className="input"
              value={category}
              onChange={(e) => setCategory(e.target.value as Category)}
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {categoryLabel(c, lang)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-muted" htmlFor="mx-amt">
              {tr(lang, "Nominal", "Amount")}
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
              {tr(lang, "Dibayar oleh", "Paid by")}
            </label>
            {!isAdmin && <span className="text-[11px] text-subtle">{tr(lang, "Terkunci ke akunmu", "Locked to your account")}</span>}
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
              <p className="text-[13.5px] font-medium text-fg">
                {tr(lang, "Jadikan Patungan (Bagi rata)", "Make Split Bill (Split evenly)")}
              </p>
              <p className="text-xs text-subtle">
                {tr(lang, "Opsional. Aktifkan hanya untuk tagihan bersama seperti WiFi.", "Optional. Enable only for shared bills like WiFi.")}
              </p>
            </div>
            <Toggle
              checked={isPatungan}
              label={tr(lang, "Jadikan Patungan (Bagi rata)", "Make Split Bill (Split evenly)")}
              onChange={(v) => setIsPatungan(v)}
            />
          </div>

          {isPatungan && (
            <fieldset className="mt-3 border-t border-line pt-3">
              <legend className="mb-2 text-xs font-medium text-muted">
                {tr(lang, "Penghuni yang ikut patungan", "Roommates included in split")}
              </legend>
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
          required={requireProofForUser}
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
  const catTotals = categoryTotals(state.expenses, now);
  const nonZeroCats = CATEGORIES.filter((cat) => catTotals[cat] > 0);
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
              title={tr(lang, "Buka Konsumsi", "Open Consumption")}
              className="flex w-full cursor-pointer items-center justify-between rounded-xl border border-line bg-surface2 px-3.5 py-3 text-left transition-colors hover:border-[var(--line-strong)] hover:bg-surface"
            >
              <div>
                <p className="flex items-center gap-1.5 text-xs text-subtle">
                  {tr(lang, "Total pengeluaran bulan ini", "Total spending this month")}
                  <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent">
                    <PieChart size={10} />
                    {tr(lang, "Konsumsi", "Consumption")}
                  </span>
                </p>
                <p className="mt-0.5 text-xs text-muted">
                  {history.filter((e) => !e.cancelled).length}{" "}
                  {tr(lang, "catatan aktif", history.filter((e) => !e.cancelled).length === 1 ? "active entry" : "active entries")}
                </p>
              </div>
              <p className="rp text-base font-semibold text-fg">{formatRp(totalMonth)}</p>
            </button>
          ) : (
            <div className="flex items-center justify-between rounded-xl border border-line bg-surface2 px-3.5 py-3">
              <div>
                <p className="text-xs text-subtle">{tr(lang, "Total pengeluaran bulan ini", "Total spending this month")}</p>
                <p className="mt-0.5 text-xs text-muted">
                  {history.filter((e) => !e.cancelled).length}{" "}
                  {tr(lang, "catatan aktif", history.filter((e) => !e.cancelled).length === 1 ? "active entry" : "active entries")}
                </p>
              </div>
              <p className="rp text-base font-semibold text-fg">{formatRp(totalMonth)}</p>
            </div>
          )}

          {nonZeroCats.length > 0 && (
            <div
              className="no-scrollbar -mt-1 flex gap-1.5 overflow-x-auto pb-0.5"
              aria-label={tr(lang, "Pengeluaran bulan ini per kategori", "Monthly spending by category")}
            >
              {nonZeroCats.map((cat) => (
                <span
                  key={cat}
                  className="inline-flex shrink-0 items-center gap-1 rounded-full border border-line bg-surface2 px-2.5 py-1 text-[11.5px] text-muted"
                >
                  <span>{categoryLabel(cat, lang)}</span>
                  <span className="text-subtle">·</span>
                  <span className="rp font-medium text-fg">{formatRp(catTotals[cat])}</span>
                </span>
              ))}
            </div>
          )}

          <div className="max-h-80 overflow-y-auto">
            {history.length === 0 ? (
              <p className="py-6 text-center text-[13px] text-subtle">
                {tr(lang, "Belum ada catatan aktivitas.", "No activity entries yet.")}
              </p>
            ) : (
              <ul className="divide-y divide-[var(--line)]">
                {history.map((e) => {
                  const proofSrc = e.proofImageUrl ?? e.proofImage;
                  const fallbackName = tr(lang, "Penghuni", "Roommate");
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
                              {tr(lang, "Patungan", "Split Bill")}
                            </span>
                          )}
                          {e.amount > 0 && !proofSrc && !e.cancelled && (
                            <span className="rounded-full bg-surface2 px-2 py-0.5 text-[10.5px] text-subtle">
                              {tr(lang, "Tanpa bukti", "No proof")}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-xs text-muted">
                          {tr(lang, "Oleh", "By")}{" "}
                          <span
                            className={
                              memberNameColorClass(state.members, e.paidBy, "")
                                ? `font-medium ${memberNameColorClass(state.members, e.paidBy)}`
                                : undefined
                            }
                          >
                            {nm(state, e.paidBy, fallbackName)}
                          </span>{" "}
                          · {formatSejarahDate(e.createdAt, nowDate, lang)} · {categoryLabel(e.category, lang)}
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
                                  uploaderName: nm(state, e.paidBy, fallbackName),
                                  timestamp: formatProofTimestamp(e.createdAt, lang),
                                  aiStatus: e.ocrSummary,
                                })
                              }
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={proofSrc}
                                alt={tr(lang, `Bukti ${e.title}`, `Proof for ${e.title}`)}
                                className="h-7 w-7 rounded object-cover"
                              />
                              <ImageIcon size={12} />
                              {tr(lang, "Lihat Bukti", "View Proof")}
                            </button>
                            {e.ocrSummary && (
                              <span className="rounded-full bg-ok-soft px-2 py-0.5 text-[10.5px] font-medium text-ok">
                                {tr(lang, "Terverifikasi AI", "AI Verified")}
                              </span>
                            )}
                          </div>
                        ) : (
                          e.receipt && (
                            <p className="mt-0.5 text-[11px] text-subtle">
                              {tr(lang, "Bukti", "Proof")} <span className="rp">{shortHash(e.receipt.hash)}</span>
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
                          {e.amount > 0 ? formatRp(e.amount) : tr(lang, "Gratis", "Free")}
                        </span>
                        {e.cancelled ? (
                          <span className="text-[11px] text-subtle">{tr(lang, "Dibatalkan", "Cancelled")}</span>
                        ) : !isReadOnlyDemo && (isAdmin || e.paidBy === activeMemberId) ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm h-6 px-2 text-[11px] text-bad hover:bg-bad-soft"
                            onClick={() => {
                              if (isReadOnlyDemo || (!isAdmin && e.paidBy !== activeMemberId)) return;
                              updateState((s) => cancelEntry(s, e.id, activeMemberId, lang));
                            }}
                          >
                            <Undo2 size={11} />
                            {tr(lang, "Batalkan", "Undo")}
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
                {copiedWa
                  ? tr(lang, "Tersalin untuk WhatsApp", "Copied for WhatsApp")
                  : tr(lang, "Salin untuk WhatsApp", "Copy for WhatsApp")}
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
                {tr(lang, "Catat Aktivitas", "Log Activity")}
              </button>
            )}
          </div>
        </div>
      </Modal>
      {manual && (
        <ManualModal
          state={state}
          activeMemberId={activeMemberId}
          memberRole={memberRole}
          onClose={() => setManual(false)}
        />
      )}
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
  memberRole,
  isReadOnlyDemo = false,
  onClose,
}: {
  state: AppState;
  activeMemberId: string | null;
  memberRole?: "admin" | "member";
  isReadOnlyDemo?: boolean;
  onClose: () => void;
}) {
  const lang = useLang();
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

  const fallbackName = tr(lang, "Penghuni", "Roommate");

  return (
    <>
      <Modal title={tr(lang, "Daftar Patungan", "Split Bills")} onClose={onClose}>
        <div className="flex flex-col gap-4">
          {bills.length === 0 ? (
            <p className="py-4 text-center text-[13.5px] text-subtle">
              {tr(
                lang,
                'Belum ada patungan aktif. Aktifkan "Jadikan Patungan" saat mencatat tagihan bersama seperti WiFi.',
                'No active split bills yet. Enable "Make Split Bill" when logging shared costs like WiFi.',
              )}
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
                          {tr(lang, "Dibayar", "Paid by")} {payer?.name ?? fallbackName} · {paidCount}/{shares.length}{" "}
                          {tr(lang, "Lunas", "Paid")}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="rp text-[13.5px] font-semibold text-fg">{formatRp(bill.amount)}</p>
                        <span
                          className={`mt-0.5 inline-block rounded-full px-2 py-0.5 text-[11px] font-medium ${
                            full ? "bg-ok-soft text-ok" : "bg-warn-soft text-warn"
                          }`}
                        >
                          {full ? tr(lang, "Lunas", "Paid") : tr(lang, "Berjalan", "Open")}
                        </span>
                      </div>
                    </div>

                    <ul className="mt-2 divide-y divide-[var(--line)]">
                      {shares.map((sh) => {
                        const isMe = sh.memberId === activeMemberId;
                        return (
                          <li key={sh.memberId} className="flex items-center justify-between gap-2 py-2 last:pb-0">
                            <div className="flex min-w-0 items-center gap-2">
                              <Avatar name={nm(state, sh.memberId, fallbackName)} index={idx(sh.memberId)} size={24} />
                              <div className="min-w-0">
                                <p className="truncate text-[13px] font-medium text-fg">
                                  <span className={memberNameColorClass(state.members, sh.memberId, "")}>
                                    {isMe
                                      ? `${nm(state, sh.memberId, fallbackName)} (${tr(lang, "kamu", "you")})`
                                      : nm(state, sh.memberId, fallbackName)}
                                  </span>
                                </p>
                                <p className="rp text-xs text-subtle">{formatRp(sh.amount)}</p>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-1.5">
                              {sh.paid ? (
                                <span className="rounded-full bg-ok-soft px-2 py-0.5 text-[11px] font-medium text-ok">
                                  {tr(lang, "Lunas", "Paid")}
                                </span>
                              ) : (
                                <>
                                  <span className="hidden rounded-full bg-warn-soft px-2 py-0.5 text-[11px] font-medium text-warn sm:inline">
                                    {tr(lang, "Belum bayar", "Unpaid")}
                                  </span>
                                  {!isReadOnlyDemo && payer?.qris && (
                                    <button
                                      type="button"
                                      className="btn btn-secondary btn-sm"
                                      onClick={() => setPaying({ bill, share: sh })}
                                      aria-label={tr(lang, `Lihat QRIS untuk ${nm(state, sh.memberId, fallbackName)}`, `View QRIS for ${nm(state, sh.memberId, fallbackName)}`)}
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
                                          : updateState((s) => setPatunganSharePaid(s, bill.id, sh.memberId, true, undefined, lang))
                                      }
                                    >
                                      {tr(lang, "Tandai Lunas", "Mark Paid")}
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
                {copiedWa
                  ? tr(lang, "Tersalin untuk WhatsApp", "Copied for WhatsApp")
                  : tr(lang, "Salin untuk WhatsApp", "Copy for WhatsApp")}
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
                {tr(lang, "Catat Aktivitas", "Log Activity")}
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
      {manual && (
        <ManualModal
          state={state}
          activeMemberId={activeMemberId}
          memberRole={memberRole}
          onClose={() => setManual(false)}
        />
      )}
    </>
  );
}

/** Giliran Hari Ini / Today's Turns Modal: Minimal, scannable daily list with roommate picker SwapTurnDropdown */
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
  const [segregatedById, setSegregatedById] = useState<Record<string, boolean>>({});
  const nowDate = new Date(now);
  const todayStr = getLocalDateStr(nowDate);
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

  const fallbackName = tr(lang, "Penghuni", "Roommate");

  return (
    <>
      <Modal
        title={tr(lang, "Giliran Hari Ini", "Today's Turns")}
        subtitle={formatLongIndoDate(todayStr, lang)}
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
            {tr(lang, "Belum ada tugas yang diatur. Tambahkan lewat Pengaturan Kamar.", "No tasks configured yet. Add them in Room Settings.")}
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
              const nextName = queue.upcomingIds[0] ? nm(state, queue.upcomingIds[0], fallbackName) : null;

              let dueTodayInterval = false;
              let schedulePart = "";
              let waDueStatus = "";

              if (c.mode === "shift") {
                const info = getShiftInfo(c, state.members, nowDate);
                schedulePart =
                  info.daysRemaining === 1
                    ? tr(lang, "Hari terakhir", "Last day")
                    : tr(lang, `Sisa ${info.daysRemaining} hari`, `${info.daysRemaining} days left`);
                waDueStatus = info.daysRemaining === 1 ? "hari terakhir" : `sisa ${info.daysRemaining} hari`;
              } else if (c.mode === "interval") {
                const info = getIntervalInfo(c, nowDate);
                dueTodayInterval = info.isDue;
                const d = clampDays(c.intervalDays, 1);
                schedulePart = info.isDue
                  ? tr(lang, `Tiap ${d} hari`, `Every ${d} ${d === 1 ? "day" : "days"}`)
                  : tr(lang, `${info.daysUntilDue} hari lagi`, `In ${info.daysUntilDue} ${info.daysUntilDue === 1 ? "day" : "days"}`);
                waDueStatus = info.isDue ? "jadwal hari ini" : `${info.daysUntilDue} hari lagi`;
              } else {
                schedulePart = tr(lang, "Giliran beli", "Purchase turn");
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
                          {tr(lang, "Hari ini", "Today")}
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
                        {assignee ? (isMine ? tr(lang, "Kamu", "You") : assignee.name) : tr(lang, "Belum ada penghuni", "None yet")}
                      </span>
                      <span> · {schedulePart}</span>
                      {nextName && (
                        <span>
                          {" "}
                          · {tr(lang, "Berikutnya", "Next up")}{" "}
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
                          title={tr(lang, "Kirim pengingat ke WhatsApp", "Send reminder via WhatsApp")}
                          aria-label={tr(lang, `Kirim pengingat ${c.name} ke WhatsApp`, `Send ${c.name} reminder via WhatsApp`)}
                          className="inline-flex h-7 items-center gap-1.5 rounded-full border border-emerald-600/30 bg-emerald-50 px-2.5 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-400 dark:hover:bg-emerald-500/20"
                        >
                          <MessageCircle size={12} />
                          <span>{tr(lang, "Ingatkan WA", "Remind WA")}</span>
                        </a>
                        <button
                          type="button"
                          onClick={() => void copyTaskReminder(c.id, waMessage)}
                          title={
                            isTaskCopied
                              ? tr(lang, "Pengingat tersalin", "Reminder copied")
                              : tr(lang, "Salin teks pengingat", "Copy reminder text")
                          }
                          aria-label={tr(lang, `Salin teks pengingat ${c.name}`, `Copy reminder text for ${c.name}`)}
                          className="btn btn-ghost btn-icon h-7 w-7 rounded-full text-subtle hover:bg-surface2 hover:text-fg"
                        >
                          {isTaskCopied ? <Check size={12} className="text-ok" /> : <Copy size={12} />}
                        </button>
                      </>
                    )}

                    {canAct && (
                      <>
                        {c.mode !== "shift" && !hasCost && isWasteChoreName(c.name) && (
                          <label
                            data-tutorial="waste-segregated"
                            className="inline-flex cursor-pointer items-center gap-1.5 text-[11.5px] text-muted select-none"
                          >
                            <input
                              type="checkbox"
                              checked={Boolean(segregatedById[c.id])}
                              onChange={(e) =>
                                setSegregatedById((prev) => ({ ...prev, [c.id]: e.target.checked }))
                              }
                              className="h-3.5 w-3.5 rounded accent-[var(--accent)]"
                            />
                            <span>{tr(lang, "Sampah terpilah (organik/anorganik)", "Waste segregated")}</span>
                          </label>
                        )}
                        {c.mode !== "shift" && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm h-7 rounded-full px-3 text-xs"
                            onClick={() => {
                              if (hasCost) {
                                setConfirmingChore(c);
                              } else {
                                const seg = Boolean(segregatedById[c.id]);
                                setSegregatedById((prev) => ({ ...prev, [c.id]: false }));
                                updateState((s) =>
                                  doneChore(
                                    s,
                                    c.id,
                                    activeMemberId,
                                    undefined,
                                    undefined,
                                    getEffectiveNow(isAdmin),
                                    undefined,
                                    undefined,
                                    undefined,
                                    undefined,
                                    lang,
                                    seg,
                                  ),
                                );
                              }
                            }}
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
