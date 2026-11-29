"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Accessibility,
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronRight,
  ChevronsUpDown,
  Eraser,
  History,
  ListChecks,
  LogOut,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  ReceiptText,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Sun,
  Volume2,
  VolumeX,
  Wallet,
  X,
} from "lucide-react";
import { Avatar, IconBadge, Logo, Toggle } from "./ui";
import ChatPanel from "./ChatPanel";
import CalendarModal from "./CalendarModal";
import { ChoresModal, ManualModal, PatunganModal, SejarahModal } from "./Modals";
import {
  getA11yServerSnapshot,
  getA11ySnapshot,
  isSpeechSynthesisSupported,
  stopSpeaking,
  subscribeA11y,
  updateA11y,
  type TextScale,
} from "@/lib/a11y";
import { doneChore, logEntry, pushMsg, resetChatMessages, setAway, swapChore } from "@/lib/actions";
import { guessCategory } from "@/lib/assistant";
import { CATEGORIES, budgetSnapshot, categoryTotals, currentMonthExpenses } from "@/lib/budget";
import { createDemoState } from "@/lib/demo";
import { formatRp } from "@/lib/format";
import { memberNameColorClass } from "@/lib/memberColors";
import { activePatunganBills, unpaidShareCount } from "@/lib/patungan";
import {
  formatShortIndoDate,
  getEffectiveAssignee,
  getLocalDateStr,
  getTodayScheduleCount,
  isIntervalTaskDue,
  turnLabel,
} from "@/lib/rotation";
import {
  getSnapshot,
  getSyncStatusServerSnapshot,
  getSyncStatusSnapshot,
  setActiveMemberId,
  setState,
  subscribeSyncStatus,
  toggleTheme,
  updateState,
} from "@/lib/storage";
import type { AppState, ChatAction, Chore, ProofMeta, VerifyReceiptResult } from "@/lib/types";

const SCALES: { value: TextScale; label: string; pct: string }[] = [
  { value: "normal", label: "Normal", pct: "100%" },
  { value: "large", label: "Besar", pct: "115%" },
  { value: "extra", label: "Ekstra", pct: "128%" },
];

const emptySub = () => () => {};

/**
 * Matches an uploaded receipt (with optional text) to the most likely active paid task.
 * Prioritizes paid tasks currently assigned to the active member (or any paid task if Admin).
 */
function findMatchingPaidTask(
  state: AppState,
  memberId: string,
  isAdmin: boolean,
  ocrResult: VerifyReceiptResult | null,
  text: string,
  now: Date,
): Chore | null {
  const paidTasks = state.chores.filter((c) => c.mode !== "shift" && (c.cost ?? 0) > 0);
  if (paidTasks.length === 0) return null;

  const eligible = paidTasks.filter((c) => {
    const eff = getEffectiveAssignee(c, state.members, now);
    return isAdmin || eff === memberId;
  });
  if (eligible.length === 0) return null;

  const haystack =
    `${text} ${ocrResult?.itemGuess ?? ""} ${ocrResult?.merchant ?? ""} ${ocrResult?.summary ?? ""}`.toLowerCase();
  const ocrAmount = ocrResult?.amount && ocrResult.amount >= 100 ? ocrResult.amount : null;

  let best: Chore | null = null;
  let bestScore = 0;

  for (const c of eligible) {
    const eff = getEffectiveAssignee(c, state.members, now);
    const isMine = eff === memberId;
    let score = 0;

    const nameTokens = c.name
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 3 && !["beli", "isi", "bayar", "uang", "tugas"].includes(t));
    for (const tok of nameTokens) {
      if (haystack.includes(tok)) score += 6;
    }
    if (c.category && c.category !== "Lainnya" && haystack.includes(c.category.toLowerCase())) {
      score += 3;
    }

    if (ocrAmount && c.cost > 0) {
      const ratio = Math.abs(ocrAmount - c.cost) / c.cost;
      if (ratio <= 0.05) score += 8;
      else if (ratio <= 0.25) score += 5;
    }

    if (score > 0 && isMine) score += 3;

    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }

  if (!best && ocrResult?.isValidReceipt && !text.trim()) {
    const myPaid = eligible.filter((c) => getEffectiveAssignee(c, state.members, now) === memberId);
    if (myPaid.length === 1) return myPaid[0];
  }

  return bestScore >= 5 ? best : null;
}

/** Dedicated "Pengaturan & Opsi" button + upward popover */
function SettingsMenu({
  isAdmin,
  onOpenSettings,
  onClearChat,
  onResetDemo,
  onLeaveRoom,
  onCloseDrawer,
}: {
  isAdmin: boolean;
  onOpenSettings: () => void;
  onClearChat: () => void;
  onResetDemo: () => void;
  onLeaveRoom: () => void;
  onCloseDrawer: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"main" | "a11y">("main");
  const wrapRef = useRef<HTMLDivElement>(null);

  const a11y = useSyncExternalStore(subscribeA11y, getA11ySnapshot, getA11yServerSnapshot);
  const ttsSupported = useSyncExternalStore(emptySub, isSpeechSynthesisSupported, () => false);
  const hasA11yActive =
    a11y.textScale !== "normal" || a11y.highContrast || a11y.reduceMotion || a11y.autoSpeak;

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        setView("main");
      }
    }
    function onDown(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setView("main");
      }
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
    };
  }, [open]);

  return (
    <div ref={wrapRef} className="relative">
      {open && (
        <div
          role="dialog"
          aria-modal="false"
          aria-label="Pengaturan dan Opsi"
          className="card animate-rise absolute bottom-full left-0 right-0 z-50 mb-2 overflow-hidden p-1.5"
        >
          {view === "main" ? (
            <div className="flex flex-col">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onCloseDrawer();
                  onOpenSettings();
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] font-medium text-fg transition-colors hover:bg-surface2"
              >
                <SlidersHorizontal size={15} className="text-muted" />
                Pengaturan Kamar
              </button>

              <button
                type="button"
                onClick={() => setView("a11y")}
                className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-[13px] text-prose transition-colors hover:bg-surface2"
              >
                <span className="flex items-center gap-2.5">
                  <Accessibility size={15} className="text-muted" />
                  Aksesibilitas
                </span>
                <span className="flex items-center gap-1.5">
                  {hasA11yActive && <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />}
                  <ChevronRight size={13} className="text-subtle" />
                </span>
              </button>

              <button
                type="button"
                onClick={toggleTheme}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] text-prose transition-colors hover:bg-surface2"
              >
                <Sun size={15} className="hidden text-muted dark:block" />
                <Moon size={15} className="text-muted dark:hidden" />
                <span className="hidden dark:inline">Mode Terang</span>
                <span className="dark:hidden">Mode Gelap</span>
              </button>

              <button
                type="button"
                disabled={!isAdmin}
                onClick={() => {
                  if (!isAdmin) return;
                  setOpen(false);
                  onClearChat();
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-[13px] transition-colors ${
                  isAdmin ? "text-prose hover:bg-surface2" : "cursor-not-allowed text-subtle/60"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Eraser size={15} className={isAdmin ? "text-muted" : "text-subtle/60"} />
                  Bersihkan Chat
                </span>
                {!isAdmin && (
                  <span className="rounded-full bg-surface2 px-2 py-0.5 text-[10px] font-medium text-subtle">
                    Khusus Admin
                  </span>
                )}
              </button>

              <div className="my-1 border-t border-line" />

              <button
                type="button"
                disabled={!isAdmin}
                onClick={() => {
                  if (!isAdmin) return;
                  setOpen(false);
                  onResetDemo();
                }}
                className={`flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-[13px] transition-colors ${
                  isAdmin ? "text-subtle hover:bg-surface2 hover:text-fg" : "cursor-not-allowed text-subtle/60"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <RotateCcw size={14} />
                  Reset Demo
                </span>
                {!isAdmin && (
                  <span className="rounded-full bg-surface2 px-2 py-0.5 text-[10px] font-medium text-subtle">
                    Khusus Admin
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  onCloseDrawer();
                  onLeaveRoom();
                }}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] text-bad transition-colors hover:bg-bad-soft"
              >
                <LogOut size={14} />
                Keluar Kamar
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-3 p-2">
              <div className="flex items-center gap-2 border-b border-line pb-2">
                <button
                  type="button"
                  onClick={() => setView("main")}
                  className="rounded-lg p-1 text-muted hover:bg-surface2 hover:text-fg"
                  aria-label="Kembali ke Pengaturan dan Opsi"
                >
                  <ArrowLeft size={14} />
                </button>
                <p className="text-[13px] font-semibold text-fg">Aksesibilitas</p>
              </div>

              <div>
                <p className="mb-1.5 text-[12px] font-medium text-muted">Ukuran Teks</p>
                <div
                  className="grid grid-cols-3 gap-1 rounded-xl border border-line bg-surface2 p-1"
                  role="radiogroup"
                  aria-label="Ukuran Teks"
                >
                  {SCALES.map((s) => {
                    const isAct = a11y.textScale === s.value;
                    return (
                      <button
                        key={s.value}
                        type="button"
                        role="radio"
                        aria-checked={isAct}
                        onClick={() => updateA11y({ textScale: s.value })}
                        className={`rounded-lg px-1.5 py-1 text-center text-[11px] font-medium transition-colors ${
                          isAct ? "bg-cta text-cta-fg" : "text-muted hover:text-fg"
                        }`}
                      >
                        <span className="block">{s.label}</span>
                        <span className="block text-[10px] opacity-80">{s.pct}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-[12px] font-medium text-fg">Kontras Tinggi</p>
                  <p className="text-[11px] text-subtle">Garis tegas WCAG AAA</p>
                </div>
                <Toggle
                  checked={a11y.highContrast}
                  label="Kontras Tinggi"
                  onChange={(v) => updateA11y({ highContrast: v })}
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-[12px] font-medium text-fg">Kurangi Animasi</p>
                  <p className="text-[11px] text-subtle">Matikan gerak transisi</p>
                </div>
                <Toggle
                  checked={a11y.reduceMotion}
                  label="Kurangi Animasi"
                  onChange={(v) => updateA11y({ reduceMotion: v })}
                />
              </div>

              <div className="border-t border-line pt-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="flex items-center gap-1.5 text-[12px] font-medium text-fg">
                      <Volume2 size={12} className="text-accent" />
                      Bacakan Otomatis
                    </p>
                    <p className="text-[11px] text-subtle">
                      {ttsSupported ? "Suara bahasa Indonesia" : "Tidak didukung browser"}
                    </p>
                  </div>
                  <Toggle
                    checked={a11y.autoSpeak && ttsSupported}
                    label="Bacakan Balasan Otomatis"
                    onChange={(v) => {
                      if (!ttsSupported) return;
                      if (!v) stopSpeaking();
                      updateA11y({ autoSpeak: v });
                    }}
                  />
                </div>
                {ttsSupported && (
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm mt-2 w-full"
                    onClick={stopSpeaking}
                  >
                    <VolumeX size={13} />
                    Hentikan Suara
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v);
          setView("main");
        }}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-[13px] font-medium text-prose transition-colors hover:bg-surface2"
      >
        <span className="flex items-center gap-2.5">
          <Settings size={15} className="text-muted" />
          Pengaturan &amp; Opsi
        </span>
        <span className="flex items-center gap-1.5">
          {hasA11yActive && <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />}
          <ChevronsUpDown size={14} className="text-subtle" />
        </span>
      </button>
    </div>
  );
}

/** Roommate persona switcher anchored in the bottom-left sidebar footer */
function RoommateSwitcher({
  state,
  activeMemberId,
  onSelect,
  onCloseDrawer,
}: {
  state: AppState;
  activeMemberId: string | null;
  onSelect: (id: string) => void;
  onCloseDrawer?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    function onDown(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
    };
  }, [open]);

  const activeIdx = Math.max(
    0,
    state.members.findIndex((m) => m.id === activeMemberId),
  );
  const active = state.members[activeIdx] ?? null;
  const activeIsAdmin = !!active && active.id === state.adminMemberId;

  return (
    <div ref={wrapRef} className="relative">
      {open && (
        <div
          role="dialog"
          aria-modal="false"
          aria-label="Pilih Penghuni Aktif"
          className="card animate-rise absolute bottom-full left-0 right-0 z-50 mb-2 overflow-hidden p-1.5"
        >
          <p className="px-2 pb-1 pt-1 text-[11px] font-medium text-subtle">Pilih Penghuni (Perangkat ini)</p>
          {state.members.length === 0 ? (
            <p className="px-2 py-2 text-xs text-subtle">Belum ada penghuni.</p>
          ) : (
            <ul className="flex max-h-48 flex-col gap-0.5 overflow-y-auto">
              {state.members.map((m, i) => {
                const selected = m.id === activeMemberId;
                const memberIsAdmin = m.id === state.adminMemberId;
                return (
                  <li key={m.id}>
                    <button
                      type="button"
                      onClick={() => {
                        onSelect(m.id);
                        setOpen(false);
                        onCloseDrawer?.();
                      }}
                      className={`flex w-full items-center gap-2 rounded-xl px-2 py-2 text-left text-[13px] transition-colors ${
                        selected ? "bg-surface2 font-medium text-fg" : "text-prose hover:bg-surface2"
                      }`}
                    >
                      <Avatar name={m.name} index={i} size={22} />
                      <span className={`min-w-0 flex-1 truncate ${memberNameColorClass(state.members, m.id, "")}`}>
                        {m.name}
                      </span>
                      {memberIsAdmin ? (
                        <span className="shrink-0 rounded-full bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent">
                          Admin
                        </span>
                      ) : (
                        <span className="shrink-0 text-[10.5px] text-subtle">Penghuni</span>
                      )}
                      {m.away && <span className="text-[10.5px] text-subtle">· Pergi</span>}
                      {selected && <Check size={14} className="shrink-0 text-accent" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-surface2"
      >
        <Avatar name={active?.name ?? "?"} index={activeIdx} size={24} />
        <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-[13px] text-prose">
          <strong className={`truncate font-medium ${memberNameColorClass(state.members, active?.id, "text-fg")}`}>
            {active?.name ?? "Belum ada"}
          </strong>
          {active &&
            (activeIsAdmin ? (
              <span className="shrink-0 rounded-full bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent">
                Admin
              </span>
            ) : (
              <span className="shrink-0 rounded-full bg-surface2 px-1.5 py-0.5 text-[10px] text-muted">
                Penghuni
              </span>
            ))}
        </span>
        <ChevronsUpDown size={14} className="shrink-0 text-subtle" />
      </button>
    </div>
  );
}

export default function AIScreen({
  state,
  activeMemberId,
  onSwitchMember,
  onOpenSettings,
  onLeaveRoom,
}: {
  state: AppState;
  activeMemberId: string | null;
  onSwitchMember: (id: string) => void;
  onOpenSettings: () => void;
  onLeaveRoom: () => void;
}) {
  const [now] = useState(() => Date.now());
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [modal, setModal] = useState<"sejarah" | "calendar" | "chores" | "patungan" | "manual" | null>(null);

  const syncStatus = useSyncExternalStore(
    subscribeSyncStatus,
    getSyncStatusSnapshot,
    getSyncStatusServerSnapshot,
  );

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMobileOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  const isAdmin = !!activeMemberId && activeMemberId === state.adminMemberId;

  /**
   * Async Groq Conversational AI pipeline with strict client-side guardrails + seamless fallback to local assistant.
   */
  async function handleSend(
    text: string,
    receipt: ProofMeta | null,
    proofImage: string | null,
    ocrResult: VerifyReceiptResult | null,
  ): Promise<boolean> {
    const cur = getSnapshot();
    if (!cur) return false;
    const me = cur.members.find((m) => m.id === activeMemberId) ?? cur.members[0] ?? null;
    const trimmedText = text.trim();
    const ocrSummary = ocrResult?.isValidReceipt && !ocrResult.fallback ? ocrResult.summary : undefined;
    const displayText =
      trimmedText || (ocrResult?.itemGuess ? `Bukti ${ocrResult.itemGuess}` : "Mengunggah bukti transaksi");

    // 1. Optimistically append user message to shared room feed so all devices see it immediately
    updateState((s) =>
      pushMsg(s, "user", displayText, {
        senderMemberId: me?.id,
        senderName: me?.name,
        proofImage: proofImage ?? undefined,
        ocrSummary,
      }),
    );

    const latestAfterUser = getSnapshot();
    if (!latestAfterUser || !me) return false;

    const nowDate = new Date();
    const userIsAdmin = me.id === latestAfterUser.adminMemberId;
    const validProof = !!proofImage && ocrResult?.isValidReceipt !== false;

    // 2. Direct photo-only upload via paperclip: auto-match active paid task or log verified receipt
    if (!trimmedText && proofImage) {
      if (ocrResult && !ocrResult.isValidReceipt) {
        updateState((s) =>
          pushMsg(
            s,
            "assistant",
            "Foto yang kamu unggah tidak terbaca sebagai struk pembayaran atau bukti QRIS yang valid. Coba unggah foto struk yang lebih jelas.",
          ),
        );
        return false;
      }

      const matchedTask = findMatchingPaidTask(latestAfterUser, me.id, userIsAdmin, ocrResult, "", nowDate);
      if (matchedTask) {
        const effId = getEffectiveAssignee(matchedTask, latestAfterUser.members, nowDate);
        const resolvedCost = ocrResult?.amount && ocrResult.amount >= 100 ? ocrResult.amount : matchedTask.cost;
        updateState((s) =>
          doneChore(
            s,
            matchedTask.id,
            me.id,
            effId ?? me.id,
            receipt ?? undefined,
            nowDate,
            resolvedCost,
            proofImage,
            ocrSummary,
          ),
        );
        return true;
      }

      const openPaidTasks = latestAfterUser.chores.filter((c) => {
        if (c.mode === "shift" || (c.cost ?? 0) <= 0) return false;
        const eff = getEffectiveAssignee(c, latestAfterUser.members, nowDate);
        return userIsAdmin || eff === me.id;
      });

      if (openPaidTasks.length > 0) {
        const listStr = openPaidTasks
          .map((c) => `**${c.name}** (${formatRp(c.cost)})`)
          .join(", ");
        const detectedPart =
          ocrResult?.isValidReceipt && ocrResult.amount
            ? `Bukti **${formatRp(ocrResult.amount)}** terbaca, tapi belum jelas untuk tugas yang mana.`
            : "Foto bukti sudah diterima, tapi belum otomatis cocok dengan satu tugas tertentu.";
        updateState((s) =>
          pushMsg(
            s,
            "assistant",
            `${detectedPart} Tugas berbayar yang sedang terbuka: ${listStr}. Bukti ini untuk tugas yang mana? Kamu bisa balas sebutkan nama tugasnya atau klik **Unggah Bukti** di bawah.`,
            { card: { type: "chores" } },
          ),
        );
        return false;
      }

      if (ocrResult?.isValidReceipt && ocrResult.amount && ocrResult.amount >= 100) {
        const title = ocrResult.itemGuess || ocrResult.merchant || "Pengeluaran";
        const category = guessCategory(`${title} ${ocrResult.summary ?? ""}`);
        updateState((s) =>
          logEntry(s, {
            title,
            category,
            amount: ocrResult.amount!,
            paidBy: me.id,
            activeMemberId: me.id,
            receipt: receipt ?? undefined,
            proofImage,
            ocrSummary,
          }),
        );
        return true;
      }

      updateState((s) =>
        pushMsg(
          s,
          "assistant",
          "Foto bukti diterima, tapi tugas atau nominalnya belum terbaca jelas. Tulis keterangan singkat (misal: \"beli galon 20rb\") sambil melampirkan foto struknya.",
          { card: { type: "chores" } },
        ),
      );
      return false;
    }

    setThinking(true);
    let usedReceipt = false;

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: trimmedText,
          activeMemberId: me.id,
          roomState: latestAfterUser,
          hasProofImage: !!proofImage,
          ocrResult,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        reply?: string;
        action?: ChatAction | null;
        error?: string;
      };
      if (!res.ok || !data.reply) {
        const errMsg =
          data.error || "Asisten AI sedang sibuk dan belum bisa merespons. Silakan kirim ulang pesanmu.";
        console.error("[AIScreen] /api/chat error:", res.status, errMsg);
        updateState((s) => pushMsg(s, "assistant", errMsg));
        return false;
      }

      const action = data.action ?? null;

      if (!action) {
        if (validProof && ocrResult?.isValidReceipt) {
          const matchedTask = findMatchingPaidTask(latestAfterUser, me.id, userIsAdmin, ocrResult, trimmedText, nowDate);
          if (matchedTask) {
            const effId = getEffectiveAssignee(matchedTask, latestAfterUser.members, nowDate);
            const resolvedCost = ocrResult.amount && ocrResult.amount >= 100 ? ocrResult.amount : matchedTask.cost;
            updateState((s) =>
              doneChore(
                s,
                matchedTask.id,
                me.id,
                effId ?? me.id,
                receipt ?? undefined,
                nowDate,
                resolvedCost,
                proofImage ?? undefined,
                ocrSummary,
              ),
            );
            return true;
          }
        }
        updateState((s) => pushMsg(s, "assistant", data.reply!));
        return false;
      }

      if (action.type === "OPEN_MODAL") {
        const cardMap = {
          giliran: { type: "chores" as const },
          sejarah: { type: "sejarah" as const },
          kalender: { type: "calendar_cta" as const },
          patungan: { type: "patungan" as const },
          catat: { type: "manual_cta" as const },
          pengaturan: undefined,
        };
        const chosenModal = action.modal;
        updateState((s) =>
          pushMsg(s, "assistant", data.reply!, chosenModal ? { card: cardMap[chosenModal] } : undefined),
        );
        if (chosenModal === "giliran") setModal("chores");
        else if (chosenModal === "sejarah") setModal("sejarah");
        else if (chosenModal === "kalender") setModal("calendar");
        else if (chosenModal === "patungan") setModal("patungan");
        else if (chosenModal === "catat") setModal("manual");
        else if (chosenModal === "pengaturan") onOpenSettings();
        return false;
      }

      if (action.type === "TOGGLE_AWAY") {
        const targetId = userIsAdmin && action.targetMemberId ? action.targetMemberId : me.id;
        const nextAway = Boolean(action.isAway);
        updateState((s) => {
          const updated = setAway(s, targetId, nextAway, nextAway);
          return pushMsg(updated, "assistant", data.reply!);
        });
        return false;
      }

      if (action.type === "SWAP_TURN") {
        const task = latestAfterUser.chores.find((c) => c.id === action.taskId);
        if (!task) {
          updateState((s) => pushMsg(s, "assistant", data.reply!));
          return false;
        }
        const effId = getEffectiveAssignee(task, latestAfterUser.members, nowDate);
        if (!userIsAdmin && effId !== me.id) {
          updateState((s) =>
            pushMsg(
              s,
              "assistant",
              `Tugas **${task.name}** saat ini bukan di giliranmu. Hanya pemilik giliran atau Admin Kamar yang dapat menukarnya.`,
            ),
          );
          return false;
        }
        const targetMember = latestAfterUser.members.find((m) => m.id === action.targetMemberId && !m.away);
        updateState((s) => swapChore(s, task.id, me.id, targetMember?.id, nowDate, data.reply));
        return false;
      }

      if (action.type === "COMPLETE_TASK") {
        const task = latestAfterUser.chores.find((c) => c.id === action.taskId);
        if (!task || task.mode === "shift") {
          updateState((s) => pushMsg(s, "assistant", data.reply!));
          return false;
        }
        const effId = getEffectiveAssignee(task, latestAfterUser.members, nowDate);
        if (!userIsAdmin && effId !== me.id) {
          updateState((s) =>
            pushMsg(
              s,
              "assistant",
              `Tugas **${task.name}** saat ini bukan di giliranmu. Hanya pemilik giliran atau Admin Kamar yang dapat menandainya selesai.`,
            ),
          );
          return false;
        }
        const resolvedCost =
          typeof action.amount === "number" && action.amount > 0
            ? action.amount
            : ocrResult?.amount ?? task.cost ?? 0;
        if (resolvedCost > 0 && latestAfterUser.room.requireTransactionProof && !validProof) {
          updateState((s) =>
            pushMsg(
              s,
              "assistant",
              `Untuk menyelesaikan **${task.name}** (${formatRp(resolvedCost)}), kamar ini mewajibkan foto struk/QRIS yang valid (termasuk Admin Kamar). Lampirkan foto lewat ikon klip di kolom chat atau klik **Unggah Bukti**.`,
              { card: { type: "chores" } },
            ),
          );
          return false;
        }
        usedReceipt = !!(receipt || proofImage);
        updateState((s) =>
          doneChore(
            s,
            task.id,
            me.id,
            effId ?? me.id,
            receipt ?? undefined,
            nowDate,
            resolvedCost,
            proofImage ?? undefined,
            ocrSummary,
            data.reply,
          ),
        );
        return usedReceipt;
      }

      if (action.type === "LOG_EXPENSE") {
        const amount =
          typeof action.amount === "number" && action.amount > 0 ? action.amount : (ocrResult?.amount ?? 0);
        if (amount > 0 && latestAfterUser.room.requireTransactionProof && !validProof) {
          updateState((s) =>
            pushMsg(
              s,
              "assistant",
              "Kamar ini mewajibkan foto struk atau bukti QRIS yang valid untuk setiap catatan pengeluaran (termasuk Admin Kamar). Lampirkan foto lewat ikon klip di kolom chat atau gunakan **Catat Aktivitas**.",
              { card: { type: "manual_cta" } },
            ),
          );
          return false;
        }
        if (validProof) {
          const matchedTask = findMatchingPaidTask(
            latestAfterUser,
            me.id,
            userIsAdmin,
            ocrResult,
            `${action.title ?? ""} ${trimmedText}`,
            nowDate,
          );
          if (matchedTask) {
            const effId = getEffectiveAssignee(matchedTask, latestAfterUser.members, nowDate);
            const resolvedCost = amount >= 100 ? amount : matchedTask.cost;
            usedReceipt = !!(receipt || proofImage);
            updateState((s) =>
              doneChore(
                s,
                matchedTask.id,
                me.id,
                effId ?? me.id,
                receipt ?? undefined,
                nowDate,
                resolvedCost,
                proofImage ?? undefined,
                ocrSummary,
              ),
            );
            return usedReceipt;
          }
        }
        if (amount < 100) {
          updateState((s) => pushMsg(s, "assistant", data.reply!));
          return false;
        }
        usedReceipt = !!(receipt || proofImage);
        const title = action.title?.trim() || ocrResult?.itemGuess || "Pengeluaran";
        const category = action.category ?? guessCategory(`${title} ${trimmedText}`);
        updateState((s) =>
          logEntry(s, {
            title,
            category,
            amount,
            paidBy: me.id,
            activeMemberId: me.id,
            receipt: receipt ?? undefined,
            proofImage: proofImage ?? undefined,
            ocrSummary,
            customReply: data.reply,
          }),
        );
        return usedReceipt;
      }

      updateState((s) => pushMsg(s, "assistant", data.reply!));
      return false;
    } catch (err) {
      console.error("[AIScreen] Network/client error calling /api/chat:", err);
      updateState((s) =>
        pushMsg(
          s,
          "assistant",
          "Koneksi ke asisten AI terputus sementara. Silakan kirim ulang pesanmu beberapa saat lagi.",
        ),
      );
      return false;
    } finally {
      setThinking(false);
    }
  }

  function handleOpenBudgetChart() {
    setMobileOpen(false);
    setModal(null);

    const cur = getSnapshot() ?? state;
    const nowTs = Date.now();
    const bSnap = budgetSnapshot(cur.expenses, cur.room.budget, nowTs);
    const paidEntries = currentMonthExpenses(cur.expenses, nowTs).filter((e) => e.amount > 0);

    let insight: string;
    if (bSnap.total <= 0) {
      insight =
        "**Belum ada pengeluaran tercatat bulan ini.** Setelah ada tugas berbayar atau catatan pengeluaran yang selesai, grafik per kategori dan per penghuni akan terisi otomatis di sini.";
    } else {
      const catTotals = categoryTotals(cur.expenses, nowTs);
      const topCat = CATEGORIES.map((cat) => ({ cat, amt: catTotals[cat] }))
        .filter((x) => x.amt > 0)
        .sort((a, b) => b.amt - a.amt)[0];

      const byMember = new Map<string, number>();
      for (const e of paidEntries) {
        byMember.set(e.paidBy, (byMember.get(e.paidBy) ?? 0) + e.amount);
      }
      const topMemberEntry = Array.from(byMember.entries()).sort((a, b) => b[1] - a[1])[0];
      const topMemberName = topMemberEntry
        ? (cur.members.find((m) => m.id === topMemberEntry[0])?.name ?? "Penghuni")
        : null;

      const topCatPct = topCat ? Math.round((topCat.amt / bSnap.total) * 100) : 0;
      const firstSentence = topCat
        ? `Pengeluaran terbesar **bulan ini** berasal dari kategori **${topCat.cat}** (**${formatRp(topCat.amt)}**, ${topCatPct}%)${
            topMemberName && topMemberEntry
              ? `, dengan kontributor terbesar **${topMemberName}** (**${formatRp(topMemberEntry[1])}**).`
              : "."
          }`
        : `Total pengeluaran tercatat **bulan ini** sebesar **${formatRp(bSnap.total)}**.`;

      const target = cur.room.budget > 0 ? cur.room.budget : 0;
      const secondSentence =
        target > 0
          ? bSnap.total > target
            ? `Total terpakai **${formatRp(bSnap.total)}** dari batas **${formatRp(target)}** (**lewat ${formatRp(bSnap.total - target)}**).`
            : `Total terpakai **${formatRp(bSnap.total)}** dari batas **${formatRp(target)}** (${bSnap.pct}%, sisa **${formatRp(target - bSnap.total)}**).`
          : `Total pengeluaran tercatat **bulan ini** adalah **${formatRp(bSnap.total)}**.`;

      insight = `${firstSentence} ${secondSentence}`;
    }

    updateState((s) => pushMsg(s, "assistant", insight, { card: { type: "budget_chart" } }));
  }

  function handleClearChat() {
    if (!isAdmin) return;
    updateState((s) => resetChatMessages(s));
    setMobileOpen(false);
  }

  function handleResetDemo() {
    if (!isAdmin) return;
    if (window.confirm("Kembalikan data ke Kos Melati 2B (demo)? Data kamar saat ini akan diganti.")) {
      const fresh = createDemoState();
      const bumped: AppState = {
        ...fresh,
        roomCode: state.roomCode || fresh.roomCode,
        stateVersion: (state.stateVersion || 1) + 1,
      };
      setState(bumped, { pushRemote: true });
      setActiveMemberId("m-kelana");
      setMobileOpen(false);
    }
  }

  const nowDate = new Date(now);
  const todayStr = getLocalDateStr(nowDate);

  // Perspective-aware summary for sidebar Giliran row
  const myShift = state.chores.find(
    (c) => c.mode === "shift" && getEffectiveAssignee(c, state.members, nowDate) === activeMemberId,
  );
  const myDueInterval = state.chores.find(
    (c) =>
      c.mode === "interval" &&
      isIntervalTaskDue(c, todayStr) &&
      getEffectiveAssignee(c, state.members, nowDate) === activeMemberId,
  );
  const myEvent = state.chores.find(
    (c) => c.mode === "event" && getEffectiveAssignee(c, state.members, nowDate) === activeMemberId,
  );
  const anyShift = state.chores.find((c) => c.mode === "shift");
  const anyDueInterval = state.chores.find((c) => c.mode === "interval" && isIntervalTaskDue(c, todayStr));
  const anyEvent = state.chores.find((c) => c.mode === "event");
  const featuredChore =
    myShift ?? myDueInterval ?? myEvent ?? anyShift ?? anyDueInterval ?? anyEvent ?? state.chores[0] ?? null;

  const giliranSummary = featuredChore
    ? `${featuredChore.name} · ${turnLabel(
        getEffectiveAssignee(featuredChore, state.members, nowDate),
        state.members,
        activeMemberId,
      )}`
    : "Belum ada tugas";

  const activeEntries = state.expenses.filter((e) => !e.cancelled);
  const sejarahSubtitle =
    activeEntries.length > 0 ? `${activeEntries.length} catatan` : "Belum ada catatan";
  const todayScheduleCount = getTodayScheduleCount(state.chores, state.members, todayStr);
  const calendarSubtitle = `${formatShortIndoDate(todayStr)} · ${
    todayScheduleCount > 0 ? `${todayScheduleCount} tugas hari ini` : "Tidak ada jadwal hari ini"
  }`;
  const patunganBills = activePatunganBills(state.expenses);
  const totalUnpaidShares = patunganBills.reduce((sum, b) => sum + unpaidShareCount(b), 0);

  // Strictly read-only Budget status block
  const budgetTarget = state.room.budget > 0 ? state.room.budget : 0;
  const budget = budgetSnapshot(state.expenses, budgetTarget, now);
  const isOverBudget = budgetTarget > 0 && budget.total > budgetTarget;
  const budgetLabel =
    budgetTarget <= 0
      ? "Belum diatur"
      : isOverBudget
        ? `Lewat ${formatRp(budget.total - budgetTarget)}`
        : `Sisa ${formatRp(budgetTarget - budget.total)}`;
  const budgetTone =
    budgetTarget <= 0
      ? "text-muted"
      : isOverBudget
        ? "text-bad"
        : budget.status === "hampir"
          ? "text-warn"
          : "text-fg";
  const budgetGrad =
    budget.status === "lewat"
      ? "from-rose-500 to-red-600"
      : budget.status === "hampir"
        ? "from-amber-400 to-orange-500"
        : "from-emerald-500 to-teal-500";
  const clampedPct = Math.max(0, Math.min(100, budget.pct));

  const syncDotCls =
    syncStatus === "synced"
      ? "bg-emerald-500"
      : syncStatus === "connecting"
        ? "bg-amber-400"
        : "bg-subtle";
  const syncText =
    syncStatus === "synced"
      ? "Tersinkron"
      : syncStatus === "connecting"
        ? "Menyambung..."
        : "Mode lokal";

  const sidebarContent = (isMobile: boolean) => (
    <div className="sidebar-surface flex h-full flex-col">
      {/* Top: Brand circular badge + Room + Live Sync Status + Collapse */}
      <div className="flex h-[56px] shrink-0 items-center justify-between gap-2 px-3.5">
        <div className="flex min-w-0 items-center gap-2.5 py-1 text-left">
          <Logo size={32} />
          <div className="min-w-0">
            <p className="truncate text-[13.5px] font-semibold leading-tight text-fg">
              {state.room.name || "Kamar Baru"}
            </p>
            <p className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-subtle">
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${syncDotCls}`} aria-hidden="true" />
              <span>{syncText}</span>
            </p>
          </div>
        </div>
        <button
          type="button"
          className="btn btn-ghost btn-icon btn-sm rounded-full"
          onClick={() => (isMobile ? setMobileOpen(false) : setSidebarOpen(false))}
          aria-label={isMobile ? "Tutup bilah samping" : "Ciutkan bilah samping"}
          title={isMobile ? "Tutup" : "Ciutkan bilah samping"}
        >
          {isMobile ? <X size={15} /> : <PanelLeftClose size={15} />}
        </button>
      </div>

      {/* Compact Primary CTA: + Catat Aktivitas */}
      <div className="px-3 pb-4 pt-1">
        <button
          type="button"
          className="btn btn-primary h-9 w-full justify-center rounded-xl text-[13px] font-medium"
          disabled={state.members.length === 0}
          onClick={() => {
            setMobileOpen(false);
            setModal("manual");
          }}
        >
          <Plus size={15} />
          Catat Aktivitas
        </button>
      </div>

      {/* Middle: Clean Status Kamar rows */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-1">
        <p className="mb-2 px-2 text-[11.5px] font-medium text-subtle">Status Kamar</p>
        <div className="flex flex-col gap-1.5">
          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              setModal("chores");
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left transition-colors hover:bg-surface2"
          >
            <IconBadge size="sm" tone="sage">
              <ListChecks size={14} />
            </IconBadge>
            <div className="min-w-0 flex-1">
              <p className="text-[12px] font-medium text-muted">Giliran</p>
              <p className="truncate text-[13px] font-medium text-fg">{giliranSummary}</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              setModal("sejarah");
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left transition-colors hover:bg-surface2"
          >
            <IconBadge size="sm" tone="sage">
              <History size={14} />
            </IconBadge>
            <div className="min-w-0 flex-1">
              <p className="text-[12px] font-medium text-muted">Sejarah</p>
              <p className="truncate text-[13px] font-medium text-fg">{sejarahSubtitle}</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              setMobileOpen(false);
              setModal("calendar");
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left transition-colors hover:bg-surface2"
          >
            <IconBadge size="sm" tone="sage">
              <CalendarDays size={14} />
            </IconBadge>
            <div className="min-w-0 flex-1">
              <p className="text-[12px] font-medium text-muted">Kalender</p>
              <p className="truncate text-[13px] font-medium text-fg">{calendarSubtitle}</p>
            </div>
          </button>

          {/* Clickable Budget status block -> inserts deterministic SVG Pie/Donut analysis card into chat */}
          {state.room.budgetEnabled && (
            <button
              type="button"
              onClick={handleOpenBudgetChart}
              title="Klik untuk analisis grafik pengeluaran"
              aria-label="Buka analisis grafik pengeluaran bulanan"
              className="flex w-full cursor-pointer items-start gap-2.5 rounded-xl px-2 py-2 text-left transition-colors hover:bg-surface2"
            >
              <IconBadge size="sm" tone="sage">
                <Wallet size={14} />
              </IconBadge>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[12px] font-medium text-muted">Budget</p>
                  {budgetTarget > 0 && <span className="rp text-[11.5px] text-subtle">{budget.pct}%</span>}
                </div>
                <p className={`rp truncate text-[13px] font-medium ${budgetTone}`}>{budgetLabel}</p>
                {budgetTarget > 0 && (
                  <div
                    className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-surface2"
                    role="progressbar"
                    aria-label="Persentase pemakaian budget bulanan"
                    aria-valuenow={clampedPct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                  >
                    <div
                      className={`h-full rounded-full bg-gradient-to-r ${budgetGrad}`}
                      style={{ width: `${clampedPct}%` }}
                    />
                  </div>
                )}
              </div>
            </button>
          )}

          {/* Shown ONLY when at least 1 active opt-in Patungan bill exists */}
          {patunganBills.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                setModal("patungan");
              }}
              className="flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left transition-colors hover:bg-surface2"
            >
              <IconBadge size="sm" tone="sage">
                <ReceiptText size={14} />
              </IconBadge>
              <div className="min-w-0 flex-1">
                <p className="text-[12px] font-medium text-muted">Patungan</p>
                <p className="truncate text-[13px] font-medium text-fg">
                  {patunganBills.length} tagihan ·{" "}
                  <span className={totalUnpaidShares > 0 ? "text-warn" : "text-ok"}>
                    {totalUnpaidShares > 0 ? `${totalUnpaidShares} belum bayar` : "Lunas"}
                  </span>
                </p>
              </div>
            </button>
          )}
        </div>
      </div>

      {/* Bottom: Pengaturan & Opsi + Penghuni switcher */}
      <div className="shrink-0 border-t border-sidebar-line p-2.5">
        <div className="flex flex-col gap-0.5">
          <SettingsMenu
            isAdmin={isAdmin}
            onOpenSettings={onOpenSettings}
            onClearChat={handleClearChat}
            onResetDemo={handleResetDemo}
            onLeaveRoom={onLeaveRoom}
            onCloseDrawer={() => setMobileOpen(false)}
          />
          <RoommateSwitcher
            state={state}
            activeMemberId={activeMemberId}
            onSelect={onSwitchMember}
            onCloseDrawer={() => setMobileOpen(false)}
          />
        </div>
      </div>
    </div>
  );

  return (
    <div className="app-canvas flex h-dvh w-full overflow-hidden">
      {/* Desktop collapsible sidebar (256px, OPEN by default) */}
      <aside
        aria-label="Navigasi Kamar"
        className={`hidden shrink-0 border-r border-sidebar-line transition-[width] duration-200 lg:block ${
          sidebarOpen ? "w-[256px]" : "w-0 overflow-hidden border-r-0"
        }`}
      >
        <div className="h-full w-[256px]">{sidebarContent(false)}</div>
      </aside>

      {/* Mobile slide-over sidebar drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="absolute inset-0 backdrop-blur-xs"
            style={{ background: "var(--scrim)" }}
            onClick={() => setMobileOpen(false)}
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Navigasi Kamar"
            className="animate-rise relative z-10 h-full w-[272px] max-w-[85vw] border-r border-sidebar-line shadow-2xl"
          >
            {sidebarContent(true)}
          </aside>
        </div>
      )}

      {/* Main Canvas (transparent so ambient Dark/Light mesh glows behind the chat) */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-transparent">
        {/* Responsive top bar: on mobile (< lg) shows menu button + room name + live Tersinkron dot; on desktop only when sidebar collapsed */}
        <header
          className={`flex h-[52px] shrink-0 items-center justify-between gap-2 bg-transparent px-3.5 sm:px-5 ${
            sidebarOpen ? "lg:hidden" : ""
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              className="icon-badge h-9 w-9 shrink-0 transition-colors hover:bg-surface2 lg:hidden"
              onClick={() => setMobileOpen(true)}
              aria-label="Buka Status Kamar"
              title="Buka Status Kamar"
            >
              <PanelLeftOpen size={16} />
            </button>
            {!sidebarOpen && (
              <button
                type="button"
                className="icon-badge hidden h-9 w-9 shrink-0 transition-colors hover:bg-surface2 lg:inline-flex"
                onClick={() => setSidebarOpen(true)}
                aria-label="Buka Status Kamar"
                title="Buka Status Kamar"
              >
                <PanelLeftOpen size={16} />
              </button>
            )}
            <div className="min-w-0 lg:hidden">
              <p className="truncate text-[13.5px] font-semibold leading-tight text-fg">
                {state.room.name || "Sekamar"}
              </p>
              <p className="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-subtle">
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${syncDotCls}`} aria-hidden="true" />
                <span>{syncText}</span>
              </p>
            </div>
          </div>
        </header>

        <ChatPanel
          state={state}
          activeMemberId={activeMemberId}
          now={now}
          thinking={thinking}
          onSend={handleSend}
          onOpenCalendar={() => setModal("calendar")}
        />
      </div>

      {modal === "manual" && (
        <ManualModal state={state} activeMemberId={activeMemberId} onClose={() => setModal(null)} />
      )}
      {modal === "sejarah" && (
        <SejarahModal
          state={state}
          activeMemberId={activeMemberId}
          now={now}
          onClose={() => setModal(null)}
          onOpenBudgetChart={handleOpenBudgetChart}
        />
      )}
      {modal === "calendar" && (
        <CalendarModal state={state} activeMemberId={activeMemberId} now={now} onClose={() => setModal(null)} />
      )}
      {modal === "patungan" && (
        <PatunganModal state={state} activeMemberId={activeMemberId} onClose={() => setModal(null)} />
      )}
      {modal === "chores" && (
        <ChoresModal state={state} activeMemberId={activeMemberId} now={now} onClose={() => setModal(null)} />
      )}
    </div>
  );
}
