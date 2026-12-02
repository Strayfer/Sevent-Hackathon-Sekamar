"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  Accessibility,
  ArrowLeft,
  CalendarClock,
  CalendarDays,
  ChevronRight,
  ChevronsUpDown,
  Clock,
  Eraser,
  Globe,
  History,
  Home,
  ListChecks,
  LogOut,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Plus,
  ReceiptText,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { Avatar, IconBadge, Logo, Toggle } from "./ui";
import ChatPanel from "./ChatPanel";
import { BudgetChartCard } from "./ChatCards";
import CalendarModal from "./CalendarModal";
import BudgetAnalyticsModal, { type AnalyticsTab } from "./BudgetAnalyticsModal";
import DemoClockPopover from "./DemoClockPopover";
import { ChoresModal, ManualModal, type ManualModalPrefill, PatunganModal, SejarahModal } from "./Modals";
import {
  getA11yServerSnapshot,
  getA11ySnapshot,
  isSpeechSynthesisSupported,
  stopSpeaking,
  subscribeA11y,
  updateA11y,
  type TextScale,
} from "@/lib/a11y";
import { doneChore, logEntry, pushMsg, resetChatMessages, setAway } from "@/lib/actions";
import { buildBudgetInsight, buildResponsibilityReport, computeConsumptionAnalytics } from "@/lib/analytics";
import {
  buildDuplicateConfirmReply,
  checkRollingDuplicatePurchase,
  guessCategory,
  matchChoreByText,
  respond,
} from "@/lib/assistant";
import { getCurrentAccessToken } from "@/lib/auth";
import { budgetSnapshot } from "@/lib/budget";
import { getEffectiveNow, getOffsetDays, getServerOffsetDays, subscribeClock } from "@/lib/clock";
import { formatReceiptMismatchMsg, formatRp, isReceiptAmountMatch } from "@/lib/format";
import { setLang, tr, useLang } from "@/lib/i18n";
import { memberNameColorClass } from "@/lib/memberColors";
import { activePatunganBills, unpaidShareCount } from "@/lib/patungan";
import {
  formatShortIndoDate,
  getEffectiveAssignee,
  getLocalDateStr,
  getTodayScheduleCount,
  isIntervalTaskDue,
} from "@/lib/rotation";
import {
  getCurrentTutorialStep,
  getTutorialServerSnapshot,
  getTutorialSnapshot,
  registerTutorialActionRunner,
  subscribeTutorial,
} from "@/lib/tutorial";
import {
  getSnapshot,
  getSyncStatusServerSnapshot,
  getSyncStatusSnapshot,
  subscribeSyncStatus,
  toggleTheme,
  updateState,
} from "@/lib/storage";
import type {
  AppState,
  ChatAction,
  ChatCard,
  Chore,
  InlineChatCardType,
  ProofMeta,
  RoomMembershipSummary,
  UserProfile,
  VerifyReceiptResult,
} from "@/lib/types";

const SCALES: { value: TextScale; label: string; pct: string }[] = [
  { value: "normal", label: "Normal", pct: "100%" },
  { value: "large", label: "Besar", pct: "115%" },
  { value: "extra", label: "Ekstra", pct: "128%" },
];

const emptySub = () => () => {};
const DAY_MS = 86_400_000;

function buildCardFromType(
  cardType: InlineChatCardType | null | undefined,
  state: AppState,
  nowMs: number,
): ChatCard | undefined {
  if (!cardType) return undefined;
  if (cardType === "chores") return { type: "chores" };
  if (cardType === "sejarah") return { type: "sejarah" };
  if (cardType === "patungan") return { type: "patungan" };
  if (cardType === "budget_chart") return { type: "budget_chart" };
  if (cardType === "calendar_cta") return { type: "calendar_cta" };
  if (cardType === "manual_cta") return { type: "manual_cta" };
  if (cardType === "responsibility") return { type: "responsibility" };
  if (cardType === "budget") {
    return { type: "budget", ...budgetSnapshot(state.expenses, state.room.budget, nowMs) };
  }
  return undefined;
}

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

/** Dedicated "Pengaturan & Opsi" button + upward popover (hides admin-only actions from regular members) */
function SettingsMenu({
  isAdmin,
  isReadOnlyDemo,
  onOpenSettings,
  onClearChat,
  onCloseDrawer,
}: {
  isAdmin: boolean;
  isReadOnlyDemo: boolean;
  onOpenSettings: () => void;
  onClearChat: () => void;
  onCloseDrawer: () => void;
}) {
  const lang = useLang();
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
                {tr(lang, "Pengaturan Kamar", "Room Settings")}
              </button>

              <button
                type="button"
                onClick={() => setView("a11y")}
                className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left text-[13px] text-prose transition-colors hover:bg-surface2"
              >
                <span className="flex items-center gap-2.5">
                  <Accessibility size={15} className="text-muted" />
                  {tr(lang, "Aksesibilitas", "Accessibility")}
                </span>
                <span className="flex items-center gap-1.5">
                  {hasA11yActive && <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />}
                  <ChevronRight size={13} className="text-subtle" />
                </span>
              </button>

              <div className="flex w-full items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-[13px] text-prose">
                <span className="flex items-center gap-2.5">
                  <Globe size={15} className="text-muted" />
                  {tr(lang, "Bahasa", "Language")}
                </span>
                <div
                  className="inline-flex rounded-full border border-line bg-surface2 p-0.5 text-[11px] font-semibold"
                  role="group"
                  aria-label={tr(lang, "Pilih bahasa", "Select language")}
                >
                  <button
                    type="button"
                    aria-pressed={lang === "id"}
                    onClick={() => setLang("id")}
                    className={`rounded-full px-2 py-0.5 transition-colors ${
                      lang === "id" ? "bg-cta text-cta-fg" : "text-muted hover:text-fg"
                    }`}
                  >
                    ID
                  </button>
                  <button
                    type="button"
                    aria-pressed={lang === "en"}
                    onClick={() => setLang("en")}
                    className={`rounded-full px-2 py-0.5 transition-colors ${
                      lang === "en" ? "bg-cta text-cta-fg" : "text-muted hover:text-fg"
                    }`}
                  >
                    EN
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={toggleTheme}
                className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] text-prose transition-colors hover:bg-surface2"
              >
                <Sun size={15} className="hidden text-muted dark:block" />
                <Moon size={15} className="text-muted dark:hidden" />
                <span className="hidden dark:inline">{tr(lang, "Mode Terang", "Light Mode")}</span>
                <span className="dark:hidden">{tr(lang, "Mode Gelap", "Dark Mode")}</span>
              </button>

              {isAdmin && !isReadOnlyDemo && (
                <>
                  <div className="my-1 border-t border-line" />
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onClearChat();
                    }}
                    className="flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left text-[13px] text-prose transition-colors hover:bg-surface2"
                  >
                    <Eraser size={15} className="text-muted" />
                    {tr(lang, "Bersihkan Chat", "Clear Chat")}
                  </button>
                </>
              )}
            </div>
          ) : (
            <div className="flex flex-col gap-3 p-2">
              <div className="flex items-center gap-2 border-b border-line pb-2">
                <button
                  type="button"
                  onClick={() => setView("main")}
                  className="rounded-lg p-1 text-muted hover:bg-surface2 hover:text-fg"
                  aria-label={tr(lang, "Kembali ke Pengaturan dan Opsi", "Back to Settings and Options")}
                >
                  <ArrowLeft size={14} />
                </button>
                <p className="text-[13px] font-semibold text-fg">{tr(lang, "Aksesibilitas", "Accessibility")}</p>
              </div>

              <div>
                <p className="mb-1.5 text-[12px] font-medium text-muted">{tr(lang, "Ukuran Teks", "Text Size")}</p>
                <div
                  className="grid grid-cols-3 gap-1 rounded-xl border border-line bg-surface2 p-1"
                  role="radiogroup"
                  aria-label={tr(lang, "Ukuran Teks", "Text Size")}
                >
                  {SCALES.map((s) => {
                    const isAct = a11y.textScale === s.value;
                    const scaleLabel =
                      s.value === "normal"
                        ? tr(lang, "Normal", "Normal")
                        : s.value === "large"
                          ? tr(lang, "Besar", "Large")
                          : tr(lang, "Ekstra", "Extra");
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
                        <span className="block">{scaleLabel}</span>
                        <span className="block text-[10px] opacity-80">{s.pct}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-[12px] font-medium text-fg">{tr(lang, "Kontras Tinggi", "High Contrast")}</p>
                  <p className="text-[11px] text-subtle">{tr(lang, "Garis tegas WCAG AAA", "Crisp WCAG AAA borders")}</p>
                </div>
                <Toggle
                  checked={a11y.highContrast}
                  label={tr(lang, "Kontras Tinggi", "High Contrast")}
                  onChange={(v) => updateA11y({ highContrast: v })}
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-[12px] font-medium text-fg">{tr(lang, "Kurangi Animasi", "Reduce Motion")}</p>
                  <p className="text-[11px] text-subtle">{tr(lang, "Matikan gerak transisi", "Disable transitions")}</p>
                </div>
                <Toggle
                  checked={a11y.reduceMotion}
                  label={tr(lang, "Kurangi Animasi", "Reduce Motion")}
                  onChange={(v) => updateA11y({ reduceMotion: v })}
                />
              </div>

              <div className="border-t border-line pt-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <p className="flex items-center gap-1.5 text-[12px] font-medium text-fg">
                      <Volume2 size={12} className="text-accent" />
                      {tr(lang, "Bacakan Otomatis", "Auto Read Aloud")}
                    </p>
                    <p className="text-[11px] text-subtle">
                      {ttsSupported
                        ? tr(lang, "Suara asisten otomatis", "Spoken assistant replies")
                        : tr(lang, "Tidak didukung browser", "Not supported in browser")}
                    </p>
                  </div>
                  <Toggle
                    checked={a11y.autoSpeak && ttsSupported}
                    label={tr(lang, "Bacakan Balasan Otomatis", "Auto Read Replies")}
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
                    {tr(lang, "Hentikan Suara", "Stop Speaking")}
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
          {tr(lang, "Pengaturan & Opsi", "Settings & Options")}
        </span>
        <span className="flex items-center gap-1.5">
          {hasA11yActive && <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />}
          <ChevronsUpDown size={14} className="text-subtle" />
        </span>
      </button>
    </div>
  );
}

/** Authenticated user profile & room switcher menu (NEVER allows switching user identity) */
function UserAccountMenu({
  state,
  userProfile,
  activeMemberId,
  memberRole,
  myRooms,
  isReadOnlyDemo,
  isDemoMode = false,
  onSwitchRoom,
  onOpenRoomHub,
  onUpdateProfileName,
  onSignOut,
  onCloseDrawer,
}: {
  state: AppState;
  userProfile: UserProfile;
  activeMemberId: string | null;
  memberRole: "admin" | "member";
  myRooms: RoomMembershipSummary[];
  isReadOnlyDemo: boolean;
  isDemoMode?: boolean;
  onSwitchRoom: (roomCode: string) => void;
  onOpenRoomHub: () => void;
  onUpdateProfileName: (name: string) => Promise<{ ok: boolean; error?: string }>;
  onSignOut: () => void;
  onCloseDrawer?: () => void;
}) {
  const lang = useLang();
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [nameDraft, setNameDraft] = useState(userProfile.displayName);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState("");
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") {
        setOpen(false);
        setEditing(false);
      }
    }
    function onDown(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setEditing(false);
      }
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
  const isAdmin = !isReadOnlyDemo && memberRole === "admin";
  const otherRooms = myRooms.filter((r) => r.roomCode !== state.roomCode);

  async function saveName(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setErr("");
    try {
      const res = await onUpdateProfileName(nameDraft);
      if (!res.ok) {
        setErr(res.error ?? tr(lang, "Gagal menyimpan nama.", "Could not save name."));
        return;
      }
      setEditing(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div ref={wrapRef} className="relative">
      {open && (
        <div
          role="dialog"
          aria-modal="false"
          aria-label={tr(lang, "Akun dan Kamar", "Account and Rooms")}
          className="card animate-rise absolute bottom-full left-0 right-0 z-50 mb-2 overflow-hidden p-2"
        >
          {/* Signed-in User Header */}
          <div className="border-b border-line px-1.5 pb-2.5">
            {editing && !isReadOnlyDemo ? (
              <form className="flex flex-col gap-1.5" onSubmit={(e) => void saveName(e)}>
                <input
                  className="input h-8 py-1 text-xs"
                  value={nameDraft}
                  onChange={(e) => setNameDraft(e.target.value)}
                  aria-label={tr(lang, "Nama profil", "Profile display name")}
                />
                {err && <p className="text-[11px] text-bad">{err}</p>}
                <div className="flex items-center justify-end gap-1">
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm h-7 px-2 text-[11px]"
                    onClick={() => setEditing(false)}
                  >
                    {tr(lang, "Batal", "Cancel")}
                  </button>
                  <button type="submit" className="btn btn-primary btn-sm h-7 px-2.5 text-[11px]" disabled={saving}>
                    {tr(lang, "Simpan", "Save")}
                  </button>
                </div>
              </form>
            ) : (
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-semibold text-fg">{userProfile.displayName}</p>
                  <p className="truncate text-[11px] text-subtle">{userProfile.email}</p>
                </div>
                {!isReadOnlyDemo && (
                  <button
                    type="button"
                    className="rounded-full p-1 text-subtle hover:bg-surface2 hover:text-fg"
                    onClick={() => {
                      setNameDraft(userProfile.displayName);
                      setErr("");
                      setEditing(true);
                    }}
                    title={tr(lang, "Ubah nama profil", "Edit display name")}
                    aria-label={tr(lang, "Ubah nama profil", "Edit display name")}
                  >
                    <Pencil size={12} />
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Separate Room Switcher (never changes user identity) */}
          {!isReadOnlyDemo && (
            <div className="border-b border-line py-1.5">
              {!isDemoMode && otherRooms.length > 0 && (
                <div className="mb-1">
                  <p className="px-1.5 pb-1 text-[10.5px] font-medium text-subtle">
                    {tr(lang, "Ganti Kamar", "Switch Room")}
                  </p>
                  <ul className="flex max-h-32 flex-col gap-0.5 overflow-y-auto">
                    {otherRooms.map((r) => (
                      <li key={r.roomCode}>
                        <button
                          type="button"
                          onClick={() => {
                            onSwitchRoom(r.roomCode);
                            setOpen(false);
                            onCloseDrawer?.();
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-prose transition-colors hover:bg-surface2"
                        >
                          <span className="truncate font-medium">{r.roomName}</span>
                          <span className="shrink-0 text-[10px] text-subtle">
                            {r.role === "admin" ? "Admin" : tr(lang, "Penghuni", "Member")}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              <button
                type="button"
                disabled={isDemoMode}
                title={
                  isDemoMode
                    ? tr(
                        lang,
                        "Fitur undang anggota dinonaktifkan pada Mode Demo offline",
                        "Member invitations are disabled in offline Demo Mode",
                      )
                    : undefined
                }
                onClick={() => {
                  if (isDemoMode) return;
                  setOpen(false);
                  onCloseDrawer?.();
                  onOpenRoomHub();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-prose transition-colors hover:bg-surface2 disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Home size={13} className="text-muted" />
                {tr(lang, "Daftar / Gabung Kamar", "All Rooms / Join Room")}
              </button>
            </div>
          )}

          {/* Sign Out */}
          <div className="pt-1.5">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onCloseDrawer?.();
                onSignOut();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-bad transition-colors hover:bg-bad-soft"
            >
              <LogOut size={13} />
              {isReadOnlyDemo || isDemoMode
                ? tr(lang, "Keluar Demo / Masuk", "Exit Demo / Sign In")
                : tr(lang, "Keluar Akun", "Sign Out")}
            </button>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className="flex w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-surface2"
      >
        <Avatar name={userProfile.displayName} index={activeIdx} size={24} />
        <span className="flex min-w-0 flex-1 items-center gap-1.5 truncate text-[13px] text-prose">
          <strong className={`truncate font-medium ${memberNameColorClass(state.members, activeMemberId, "text-fg")}`}>
            {userProfile.displayName}
          </strong>
          {isReadOnlyDemo || isDemoMode ? (
            <span className="shrink-0 rounded-full bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent">
              Demo
            </span>
          ) : isAdmin ? (
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-accent-soft px-1.5 py-0.5 text-[10px] font-medium text-accent">
              <ShieldCheck size={9} />
              Admin
            </span>
          ) : (
            <span className="shrink-0 rounded-full bg-surface2 px-1.5 py-0.5 text-[10px] text-muted">
              {tr(lang, "Penghuni", "Member")}
            </span>
          )}
        </span>
        <ChevronsUpDown size={14} className="shrink-0 text-subtle" />
      </button>
    </div>
  );
}

export default function AIScreen({
  state,
  activeMemberId,
  memberRole,
  userProfile,
  myRooms,
  isReadOnlyDemo = false,
  isDemoMode = false,
  onSwitchRoom,
  onOpenRoomHub,
  onUpdateProfileName,
  onOpenSettings,
  onSignOut,
}: {
  state: AppState;
  activeMemberId: string | null;
  memberRole: "admin" | "member";
  userProfile: UserProfile;
  myRooms: RoomMembershipSummary[];
  isReadOnlyDemo?: boolean;
  isDemoMode?: boolean;
  onSwitchRoom: (roomCode: string) => void;
  onOpenRoomHub: () => void;
  onUpdateProfileName: (name: string) => Promise<{ ok: boolean; error?: string }>;
  onOpenSettings: () => void;
  onSignOut: () => void;
}) {
  const lang = useLang();
  const isDemo = isDemoMode || state.isDemo;
  // Trusted role comes strictly from public.room_members (never client-impersonatable)
  const isAdmin = !isReadOnlyDemo && memberRole === "admin";
  const rawOffsetDays = useSyncExternalStore(subscribeClock, getOffsetDays, getServerOffsetDays);
  const demoOffsetDays = isAdmin ? rawOffsetDays : 0;
  const [baseNowMs, setBaseNowMs] = useState(() => Date.now());
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [dateTransitioning, setDateTransitioning] = useState(false);
  const [dateShiftSeq, setDateShiftSeq] = useState(0);
  const [clockPopoverOpen, setClockPopoverOpen] = useState(false);
  const [analyticsTab, setAnalyticsTab] = useState<AnalyticsTab>("budget");
  const [manualPrefill, setManualPrefill] = useState<ManualModalPrefill | null>(null);
  const [modal, setModal] = useState<"sejarah" | "calendar" | "chores" | "patungan" | "manual" | "analytics" | null>(
    null,
  );
  const prevOffsetRef = useRef(demoOffsetDays);
  const shiftTimerRef = useRef<number | null>(null);

  // Reset chat and play brief AI typing animation whenever simulated day changes in Waktu Demo
  useEffect(() => {
    if (prevOffsetRef.current === demoOffsetDays) return;
    prevOffsetRef.current = demoOffsetDays;
    if (shiftTimerRef.current !== null) {
      window.clearTimeout(shiftTimerRef.current);
      shiftTimerRef.current = null;
    }
    updateState((s) => (s.chatMessages.length > 0 ? resetChatMessages(s) : s));
    const raf = window.requestAnimationFrame(() => {
      setDateTransitioning(true);
      setDateShiftSeq((n) => n + 1);
      shiftTimerRef.current = window.setTimeout(() => {
        setDateTransitioning(false);
        shiftTimerRef.current = null;
      }, 420);
    });
    return () => {
      window.cancelAnimationFrame(raf);
    };
  }, [demoOffsetDays]);

  useEffect(() => {
    return () => {
      if (shiftTimerRef.current !== null) {
        window.clearTimeout(shiftTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setBaseNowMs(Date.now()), 60000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!clockPopoverOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setClockPopoverOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clockPopoverOpen]);

  const now = baseNowMs + demoOffsetDays * DAY_MS;

  const syncStatus = useSyncExternalStore(
    subscribeSyncStatus,
    getSyncStatusSnapshot,
    getSyncStatusServerSnapshot,
  );
  const tutorial = useSyncExternalStore(subscribeTutorial, getTutorialSnapshot, getTutorialServerSnapshot);
  const tutorialOpenedDrawerRef = useRef(false);
  const tutorialOpenedModalRef = useRef(false);

  // Register deterministic tutorial entryAction runner so modals & tabs open BEFORE TutorialOverlay measures targets
  useEffect(() => {
    return registerTutorialActionRunner((step) => {
      if (step.screen !== "ai") return;
      if (step.entryAction === "open-consumption-budget") {
        tutorialOpenedModalRef.current = true;
        setMobileOpen(false);
        setAnalyticsTab("budget");
        setModal("analytics");
      } else if (
        step.entryAction === "open-consumption-resources" ||
        step.entryAction === "open-responsibility-report"
      ) {
        tutorialOpenedModalRef.current = true;
        setMobileOpen(false);
        setAnalyticsTab("consumption");
        setModal("analytics");
      } else if (step.entryAction === "close-modals" || !step.entryAction) {
        if (tutorialOpenedModalRef.current) {
          tutorialOpenedModalRef.current = false;
          setModal(null);
        }
      }
    });
  }, []);

  // Coordinate mobile drawer & desktop sidebar programmatically for tutorial nav-* steps (and close cleanly on skip/complete)
  useEffect(() => {
    if (!tutorial.active && tutorialOpenedModalRef.current) {
      tutorialOpenedModalRef.current = false;
      const raf = window.requestAnimationFrame(() => setModal(null));
      return () => window.cancelAnimationFrame(raf);
    }
    const step = getCurrentTutorialStep(tutorial);
    if (step && step.screen === "ai" && step.mobileDrawer) {
      const raf = window.requestAnimationFrame(() => {
        if (window.innerWidth < 1024) {
          tutorialOpenedDrawerRef.current = true;
          setMobileOpen(true);
        } else {
          setSidebarOpen(true);
        }
      });
      return () => window.cancelAnimationFrame(raf);
    }
    if (tutorialOpenedDrawerRef.current) {
      tutorialOpenedDrawerRef.current = false;
      const raf = window.requestAnimationFrame(() => setMobileOpen(false));
      return () => window.cancelAnimationFrame(raf);
    }
  }, [tutorial]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMobileOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobileOpen]);

  /**
   * Async Groq Conversational AI pipeline with strict client-side guardrails + seamless fallback to local assistant.
   */
  async function handleSend(
    text: string,
    receipt: ProofMeta | null,
    proofImage: string | null,
    ocrResult: VerifyReceiptResult | null,
    opts?: { forceDuplicate?: boolean; skipUserPush?: boolean; choreId?: string; amount?: number },
  ): Promise<boolean> {
    if (isReadOnlyDemo) return false;
    const cur = getSnapshot();
    if (!cur) return false;
    const me = cur.members.find((m) => m.id === activeMemberId) ?? cur.members[0] ?? null;
    const trimmedText = text.trim();
    const ocrSummary = ocrResult?.isValidReceipt && !ocrResult.fallback ? ocrResult.summary : undefined;
    const displayText =
      trimmedText ||
      (ocrResult?.itemGuess
        ? tr(lang, `Bukti ${ocrResult.itemGuess}`, `Receipt for ${ocrResult.itemGuess}`)
        : tr(lang, "Mengunggah bukti transaksi", "Uploading transaction proof"));

    // 1. Optimistically append user message to shared room feed so all devices see it immediately
    if (!opts?.skipUserPush) {
      updateState((s) =>
        pushMsg(s, "user", displayText, {
          senderMemberId: me?.id,
          senderName: me?.name,
          proofImage: proofImage ?? undefined,
          ocrSummary,
        }),
      );
    }

    const latestAfterUser = getSnapshot();
    if (!latestAfterUser || !me) return false;

    const nowDate = getEffectiveNow(isAdmin);
    const userIsAdmin = me.id === latestAfterUser.adminMemberId;
    const validProof = !!proofImage && ocrResult?.isValidReceipt !== false;

    const maybePromptDuplicate = (candidateChoreId: string | undefined, resolvedAmount: number | undefined): boolean => {
      if (opts?.forceDuplicate || !candidateChoreId) return false;
      const dup = checkRollingDuplicatePurchase(latestAfterUser, candidateChoreId, nowDate.getTime(), lang);
      if (!dup) return false;
      const payload = buildDuplicateConfirmReply(dup, resolvedAmount, trimmedText || undefined, lang);
      updateState((s) => pushMsg(s, "assistant", payload.reply, { card: payload.card }));
      return true;
    };

    if (!trimmedText && !proofImage && opts?.forceDuplicate && opts?.choreId) {
      const target = latestAfterUser.chores.find((c) => c.id === opts.choreId);
      if (target && target.mode !== "shift") {
        const effId = getEffectiveAssignee(target, latestAfterUser.members, nowDate);
        updateState((s) =>
          doneChore(
            s,
            target.id,
            me.id,
            effId ?? me.id,
            undefined,
            nowDate,
            opts.amount ?? target.cost,
            undefined,
            undefined,
            undefined,
            lang,
          ),
        );
      }
      return false;
    }

    // 2. Direct photo-only upload via paperclip: auto-match active paid task or log verified receipt
    if (!trimmedText && proofImage) {
      if (ocrResult && !ocrResult.isValidReceipt) {
        updateState((s) =>
          pushMsg(
            s,
            "assistant",
            tr(
              lang,
              "Foto yang kamu unggah tidak terbaca sebagai struk pembayaran atau bukti QRIS yang valid. Coba unggah foto struk yang lebih jelas.",
              "The uploaded photo could not be read as a valid payment receipt or QRIS proof. Please upload a clearer photo.",
            ),
          ),
        );
        return false;
      }

      const matchedTask = findMatchingPaidTask(latestAfterUser, me.id, userIsAdmin, ocrResult, "", nowDate);
      if (matchedTask) {
        const expectedCost = matchedTask.cost ?? 0;
        if (expectedCost > 0 && ocrResult && !isReceiptAmountMatch(ocrResult.amount, expectedCost)) {
          updateState((s) => pushMsg(s, "assistant", formatReceiptMismatchMsg(ocrResult.amount, expectedCost, lang)));
          return false;
        }
        const effId = getEffectiveAssignee(matchedTask, latestAfterUser.members, nowDate);
        const resolvedCost = expectedCost > 0 ? expectedCost : (ocrResult?.amount ?? 0);
        if (maybePromptDuplicate(matchedTask.id, resolvedCost)) return false;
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
            undefined,
            lang,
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
      // 100% offline client-side Chat AI in Demo Mode (ZERO Supabase or server API calls)
      if (isDemo || latestAfterUser.isDemo) {
        await new Promise((resolve) => window.setTimeout(resolve, 360));
        const localRes = respond(
          latestAfterUser,
          me.id,
          trimmedText,
          receipt,
          nowDate.getTime(),
          proofImage,
          ocrResult,
          true,
          lang,
          Boolean(opts?.forceDuplicate),
        );
        updateState(() => localRes.state);
        return localRes.usedReceipt;
      }

      const accessToken = await getCurrentAccessToken();
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
      const res = await fetch("/api/chat", {
        method: "POST",
        headers,
        body: JSON.stringify({
          message: trimmedText,
          activeMemberId: me.id,
          roomState: latestAfterUser,
          hasProofImage: !!proofImage,
          ocrResult,
          lang,
          clientNowMs: isAdmin ? nowDate.getTime() : undefined,
        }),
      });

      const data = (await res.json().catch(() => ({}))) as {
        reply?: string;
        card?: InlineChatCardType | null;
        action?: ChatAction | null;
        prefillExpense?: ManualModalPrefill | null;
        error?: string;
      };
      if (!res.ok || !data.reply) {
        const errMsg =
          data.error || "Asisten AI sedang sibuk dan belum bisa merespons. Silakan kirim ulang pesanmu.";
        console.error("[AIScreen] /api/chat error:", res.status, errMsg);
        updateState((s) => pushMsg(s, "assistant", errMsg));
        return false;
      }

      if (data.prefillExpense) {
        updateState((s) => pushMsg(s, "assistant", data.reply!));
        if (!isAdmin) {
          setManualPrefill(data.prefillExpense);
          setModal("manual");
        }
        return false;
      }

      const inlineCard = buildCardFromType(data.card, latestAfterUser, nowDate.getTime());
      const action = data.action ?? null;

      if (!action) {
        if (validProof && ocrResult?.isValidReceipt) {
          const matchedTask = findMatchingPaidTask(latestAfterUser, me.id, userIsAdmin, ocrResult, trimmedText, nowDate);
          if (matchedTask) {
            const expectedCost = matchedTask.cost ?? 0;
            if (expectedCost > 0 && !isReceiptAmountMatch(ocrResult.amount, expectedCost)) {
              updateState((s) => pushMsg(s, "assistant", formatReceiptMismatchMsg(ocrResult.amount, expectedCost, lang)));
              return false;
            }
            const effId = getEffectiveAssignee(matchedTask, latestAfterUser.members, nowDate);
            const resolvedCost = expectedCost > 0 ? expectedCost : (ocrResult.amount ?? 0);
            if (maybePromptDuplicate(matchedTask.id, resolvedCost)) return false;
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
        updateState((s) => pushMsg(s, "assistant", data.reply!, inlineCard ? { card: inlineCard } : undefined));
        return false;
      }

      if (action.type === "OPEN_MODAL") {
        // Client-side guard: NEVER auto-open giliran/sejarah/patungan/kalender/catat modals from chat.
        // Convert them strictly to inline chat cards; modals stay reachable only via sidebar/toolbar buttons.
        const cardMap: Partial<Record<NonNullable<ChatAction["modal"]>, InlineChatCardType>> = {
          giliran: "chores",
          sejarah: "sejarah",
          kalender: "calendar_cta",
          patungan: "patungan",
          catat: "manual_cta",
        };
        const mappedCard = (action.modal ? buildCardFromType(cardMap[action.modal], latestAfterUser, nowDate.getTime()) : undefined) ?? inlineCard;
        updateState((s) =>
          pushMsg(s, "assistant", data.reply!, mappedCard ? { card: mappedCard } : undefined),
        );
        if (action.modal === "pengaturan") {
          onOpenSettings();
        }
        return false;
      }

      if (action.type === "TOGGLE_AWAY") {
        const targetId = userIsAdmin && action.targetMemberId ? action.targetMemberId : me.id;
        const nextAway = Boolean(action.isAway);
        updateState((s) => {
          const updated = setAway(s, targetId, nextAway, nextAway, nowDate);
          return pushMsg(updated, "assistant", data.reply!);
        });
        return false;
      }

      if (action.type === "SWAP_TURN") {
        // Prevent accidental turn swaps from chat; guide user to Giliran Hari Ini modal
        updateState((s) =>
          pushMsg(
            s,
            "assistant",
            tr(
              lang,
              "Untuk menukar giliran tugas dengan aman, buka **Giliran Hari Ini** lalu gunakan menu **Tukar** pada tugas yang dimaksud.",
              "To swap a task turn safely, open **Today's Turns** and use the **Swap** menu on that task.",
            ),
            { card: { type: "chores" } },
          ),
        );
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
              tr(
                lang,
                `Tugas **${task.name}** saat ini bukan di giliranmu. Hanya pemilik giliran atau Admin Kamar yang dapat menandainya selesai.`,
                `**${task.name}** is not currently your turn. Only the assigned roommate or Room Admin can mark it done.`,
              ),
            ),
          );
          return false;
        }
        const taskCost = task.cost ?? 0;
        const resolvedCost =
          taskCost > 0
            ? taskCost
            : typeof action.amount === "number" && action.amount > 0
              ? action.amount
              : (ocrResult?.amount ?? 0);
        if (resolvedCost > 0 && latestAfterUser.room.requireTransactionProof && !validProof) {
          updateState((s) =>
            pushMsg(
              s,
              "assistant",
              tr(
                lang,
                `Untuk menyelesaikan **${task.name}** (${formatRp(resolvedCost)}), kamar ini mewajibkan foto struk/QRIS yang valid (termasuk Admin Kamar). Lampirkan foto lewat ikon klip di kolom chat atau klik **Unggah Bukti**.`,
                `To complete **${task.name}** (${formatRp(resolvedCost)}), this room requires a valid receipt/QRIS photo (including Room Admins). Attach a photo via the paperclip icon or click **Upload Proof**.`,
              ),
              { card: { type: "chores" } },
            ),
          );
          return false;
        }
        if (taskCost > 0 && (proofImage || ocrResult) && !isReceiptAmountMatch(ocrResult?.amount, taskCost)) {
          updateState((s) => pushMsg(s, "assistant", formatReceiptMismatchMsg(ocrResult?.amount, taskCost, lang)));
          return false;
        }
        if (maybePromptDuplicate(task.id, resolvedCost)) return false;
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
            lang,
          ),
        );
        return usedReceipt;
      }

      if (action.type === "LOG_EXPENSE") {
        const amount =
          typeof action.amount === "number" && action.amount > 0 ? action.amount : (ocrResult?.amount ?? 0);
        const isPatungan =
          Boolean(action.isPatungan) || /\b(patungan|bagi rata|patung|split)\b/i.test(trimmedText);
        const title =
          action.title?.trim() ||
          ocrResult?.itemGuess ||
          (isPatungan ? tr(lang, "Patungan", "Split Bill") : "Pengeluaran");
        const category = action.category ?? guessCategory(`${title} ${trimmedText}`);

        if (amount > 0 && latestAfterUser.room.requireTransactionProof && !isAdmin && !validProof) {
          const msg = isPatungan
            ? tr(lang, "Unggah bukti struk/QRIS untuk patungan ini dulu.", "Upload a receipt/QRIS proof for this split bill first.")
            : tr(lang, "Unggah bukti struk/QRIS untuk pengeluaran ini dulu.", "Upload a receipt/QRIS proof for this expense first.");
          updateState((s) => pushMsg(s, "assistant", msg));
          setManualPrefill({ title, amount, category, isPatungan });
          setModal("manual");
          return false;
        }
        if (validProof && !isPatungan) {
          const matchedTask = findMatchingPaidTask(
            latestAfterUser,
            me.id,
            userIsAdmin,
            ocrResult,
            `${action.title ?? ""} ${trimmedText}`,
            nowDate,
          );
          if (matchedTask) {
            const expectedCost = matchedTask.cost ?? 0;
            if (expectedCost > 0 && ocrResult && !isReceiptAmountMatch(ocrResult.amount, expectedCost)) {
              updateState((s) => pushMsg(s, "assistant", formatReceiptMismatchMsg(ocrResult.amount, expectedCost, lang)));
              return false;
            }
            const effId = getEffectiveAssignee(matchedTask, latestAfterUser.members, nowDate);
            const resolvedCost = expectedCost > 0 ? expectedCost : (amount >= 100 ? amount : 0);
            if (maybePromptDuplicate(matchedTask.id, resolvedCost)) return false;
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
        if (amount >= 100 && validProof && ocrResult && typeof action.amount === "number" && action.amount > 0 && !isReceiptAmountMatch(ocrResult.amount, action.amount)) {
          updateState((s) => pushMsg(s, "assistant", formatReceiptMismatchMsg(ocrResult.amount, action.amount!, lang)));
          return false;
        }
        if (amount < 100) {
          updateState((s) => pushMsg(s, "assistant", data.reply!));
          return false;
        }
        const matchedEventChore = matchChoreByText(
          latestAfterUser.chores,
          `${action.title ?? ""} ${trimmedText}`.toLowerCase(),
        );
        if (!isPatungan && matchedEventChore?.mode === "event" && maybePromptDuplicate(matchedEventChore.id, amount)) {
          return false;
        }
        usedReceipt = !!(receipt || proofImage);
        const activeIds = latestAfterUser.members.filter((m) => !m.away).map((m) => m.id);
        if (!activeIds.includes(me.id)) activeIds.push(me.id);
        updateState((s) =>
          logEntry(s, {
            title,
            category,
            amount,
            paidBy: me.id,
            activeMemberId: me.id,
            isPatungan,
            participants: isPatungan ? activeIds : undefined,
            receipt: receipt ?? undefined,
            proofImage: proofImage ?? undefined,
            ocrSummary,
            customReply: isPatungan ? undefined : data.reply,
            lang,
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

  function handleOpenBudgetAnalytics() {
    setMobileOpen(false);
    setAnalyticsTab("budget");
    setModal("analytics");
  }

  function handleSendBudgetToChat() {
    setMobileOpen(false);
    setModal(null);
    const cur = getSnapshot() ?? state;
    const insight = buildBudgetInsight(cur, getEffectiveNow(isAdmin).getTime(), lang);
    updateState((s) => pushMsg(s, "assistant", insight, { card: { type: "budget_chart" } }));
  }

  function handleSendResponsibilityToChat() {
    setMobileOpen(false);
    setModal(null);
    const cur = getSnapshot() ?? state;
    const rep = buildResponsibilityReport(cur, getEffectiveNow(isAdmin).getTime(), lang);
    const nonEssStatus = rep.nonEssential.status === "boros" ? "Boros" : "Hemat";
    const summary = tr(
      lang,
      `Ringkasan **Utilitas & Non-Esensial (${rep.monthLabel})**: total **${formatRp(rep.totalSpend)}**, proyeksi **${formatRp(rep.projection.projectedSpend)}**, non-esensial **${formatRp(rep.nonEssential.nonEssentialSpend)}** (**${rep.nonEssential.shareOfSpendPct}%** · **${nonEssStatus}**).`,
      `**Utilities & Non-Essential (${rep.monthLabel})** summary: total **${formatRp(rep.totalSpend)}**, projected **${formatRp(rep.projection.projectedSpend)}**, non-essential **${formatRp(rep.nonEssential.nonEssentialSpend)}** (**${rep.nonEssential.shareOfSpendPct}%** · **${nonEssStatus}**).`,
    );
    updateState((s) => pushMsg(s, "assistant", summary, { card: { type: "responsibility" } }));
  }

  function handleClearChat() {
    if (!isAdmin || isReadOnlyDemo) return;
    updateState((s) => resetChatMessages(s));
    setMobileOpen(false);
  }

  const nowDate = new Date(now);
  const todayStr = getLocalDateStr(nowDate);

  // Perspective-aware summary for sidebar Giliran row
  const myTodayTaskCount = state.chores.filter((c) => {
    if (getEffectiveAssignee(c, state.members, nowDate) !== activeMemberId) return false;
    if (c.mode === "interval") return isIntervalTaskDue(c, todayStr);
    return true;
  }).length;

  const giliranSummary =
    state.chores.length > 0
      ? tr(
          lang,
          `Giliran kamu · ${myTodayTaskCount} tugas hari ini`,
          `Your turns · ${myTodayTaskCount} ${myTodayTaskCount === 1 ? "task" : "tasks"} today`,
        )
      : tr(lang, "Belum ada tugas", "None yet");

  const activeEntries = state.expenses.filter((e) => !e.cancelled);
  const sejarahSubtitle =
    activeEntries.length > 0
      ? tr(
          lang,
          `${activeEntries.length} catatan`,
          `${activeEntries.length} ${activeEntries.length === 1 ? "entry" : "entries"}`,
        )
      : tr(lang, "Belum ada catatan", "None yet");
  const todayScheduleCount = getTodayScheduleCount(state.chores, state.members, todayStr);
  const calendarSubtitle = `${formatShortIndoDate(todayStr, lang)} · ${
    todayScheduleCount > 0
      ? tr(
          lang,
          `${todayScheduleCount} tugas hari ini`,
          `${todayScheduleCount} ${todayScheduleCount === 1 ? "task" : "tasks"} today`,
        )
      : tr(lang, "Tidak ada jadwal hari ini", "No schedule today")
  }`;
  const patunganBills = activePatunganBills(state.expenses);
  const totalUnpaidShares = patunganBills.reduce((sum, b) => sum + unpaidShareCount(b), 0);

  // Strictly read-only Budget status block
  const budgetTarget = state.room.budget > 0 ? state.room.budget : 0;
  const budget = budgetSnapshot(state.expenses, budgetTarget, now);
  const isOverBudget = budgetTarget > 0 && budget.total > budgetTarget;
  const budgetLabel =
    budgetTarget <= 0
      ? tr(lang, "Tanpa batas", "No cap")
      : isOverBudget
        ? tr(lang, `Lewat ${formatRp(budget.total - budgetTarget)}`, `Over ${formatRp(budget.total - budgetTarget)}`)
        : tr(lang, `Sisa ${formatRp(budgetTarget - budget.total)}`, `Left ${formatRp(budgetTarget - budget.total)}`);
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
  const projectedSpend = useMemo(
    () => computeConsumptionAnalytics(state, now, "this_month", lang).projection.projectedSpend,
    [state, now, lang],
  );
  const projectedBudgetPct = budgetTarget > 0 ? Math.round((projectedSpend / budgetTarget) * 100) : null;

  const syncDotCls =
    syncStatus === "synced"
      ? "bg-emerald-500"
      : syncStatus === "connecting"
        ? "bg-amber-400"
        : "bg-subtle";
  const syncText =
    syncStatus === "synced"
      ? tr(lang, "Tersinkron", "Synced")
      : syncStatus === "connecting"
        ? tr(lang, "Menyambung...", "Connecting...")
        : tr(lang, "Mode lokal", "Local mode");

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

      {/* Sidebar Hero: Konsumsi (Live Mini-Donut + Remaining/Spend + Projection) */}
      <div className="px-3 pb-2 pt-1">
        <button
          type="button"
          data-tutorial="nav-analytics"
          onClick={handleOpenBudgetAnalytics}
          title={tr(
            lang,
            "Buka Konsumsi (Anggaran, Utilitas & Non-Esensial, Beban Kerja)",
            "Open Consumption (Budget, Utilities & Non-Essential, Workload)",
          )}
          aria-label={tr(lang, "Buka Konsumsi", "Open Consumption")}
          className="flex w-full cursor-pointer items-center gap-2.5 rounded-2xl border border-line bg-surface px-2.5 py-2 text-left transition-colors hover:border-[var(--line-strong)] hover:bg-surface2"
        >
          <BudgetChartCard state={state} now={now} size="sm" />
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <p className="truncate text-[11.5px] font-medium text-muted">{tr(lang, "Konsumsi", "Consumption")}</p>
              {budgetTarget > 0 && <span className="rp shrink-0 text-[11px] text-subtle">{budget.pct}%</span>}
            </div>
            {budgetTarget > 0 ? (
              <>
                <p className={`rp truncate text-[12.5px] font-semibold ${budgetTone}`}>
                  {budgetLabel} · {tr(lang, `Proyeksi ${projectedBudgetPct ?? 0}%`, `Proj. ${projectedBudgetPct ?? 0}%`)}
                </p>
                <div
                  className="mt-1.5 h-[3px] overflow-hidden rounded-full bg-surface2"
                  role="progressbar"
                  aria-label={tr(lang, "Persentase konsumsi terhadap batas", "Consumption percentage of cap")}
                  aria-valuenow={clampedPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className={`h-full rounded-full bg-gradient-to-r ${budgetGrad}`}
                    style={{ width: `${clampedPct}%` }}
                  />
                </div>
              </>
            ) : (
              <>
                <p className="rp truncate text-[12.5px] font-semibold text-fg">
                  {formatRp(budget.total)} · {budgetLabel}
                </p>
                <p className="rp mt-0.5 truncate text-[11px] text-muted">
                  {tr(lang, `Proyeksi ${formatRp(projectedSpend)}`, `Proj. ${formatRp(projectedSpend)}`)}
                </p>
              </>
            )}
          </div>
        </button>
      </div>

      {/* Middle: Clean Status Kamar rows + Secondary + Catat Aktivitas below list */}
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-1">
        <p className="mb-2 px-2 text-[11.5px] font-medium text-subtle">{tr(lang, "Status Kamar", "Room Status")}</p>
        <div className="flex flex-col gap-1.5">
          <button
            type="button"
            data-tutorial="nav-giliran"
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
              <p className="text-[12px] font-medium text-muted">{tr(lang, "Giliran", "Turns")}</p>
              <p className="text-[13px] font-medium leading-snug text-fg">{giliranSummary}</p>
            </div>
          </button>

          <button
            type="button"
            data-tutorial="nav-sejarah"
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
              <p className="text-[12px] font-medium text-muted">{tr(lang, "Sejarah", "History")}</p>
              <p className="truncate text-[13px] font-medium text-fg">{sejarahSubtitle}</p>
            </div>
          </button>

          <button
            type="button"
            data-tutorial="nav-kalender"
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
              <p className="text-[12px] font-medium text-muted">{tr(lang, "Kalender", "Calendar")}</p>
              <p className="truncate text-[13px] font-medium text-fg">{calendarSubtitle}</p>
            </div>
          </button>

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
                <p className="text-[12px] font-medium text-muted">{tr(lang, "Patungan", "Split Bills")}</p>
                <p className="truncate text-[13px] font-medium text-fg">
                  {patunganBills.length}{" "}
                  {tr(lang, "tagihan", patunganBills.length === 1 ? "bill" : "bills")} ·{" "}
                  <span className={totalUnpaidShares > 0 ? "text-warn" : "text-ok"}>
                    {totalUnpaidShares > 0
                      ? tr(lang, `${totalUnpaidShares} belum bayar`, `${totalUnpaidShares} unpaid`)
                      : tr(lang, "Lunas", "Paid")}
                  </span>
                </p>
              </div>
            </button>
          )}

          <button
            type="button"
            disabled={state.members.length === 0 || isReadOnlyDemo}
            onClick={() => {
              if (isReadOnlyDemo) return;
              setMobileOpen(false);
              setModal("manual");
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-left transition-colors hover:bg-surface2 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <IconBadge size="sm" tone="sage">
              <Plus size={16} />
            </IconBadge>
            <div className="min-w-0 flex-1">
              <p className="text-[12px] font-medium text-muted">{tr(lang, "Catat Aktivitas", "Log Activity")}</p>
              <p className="truncate text-[13px] font-medium text-fg">
                {tr(lang, "Catat manual atau unggah bukti", "Log manually or upload proof")}
              </p>
            </div>
          </button>
        </div>
      </div>

      {/* Bottom: Pengaturan & Opsi + Authenticated User Profile Menu */}
      <div className="shrink-0 border-t border-sidebar-line p-2.5">
        <div className="flex flex-col gap-0.5">
          <SettingsMenu
            isAdmin={isAdmin}
            isReadOnlyDemo={isReadOnlyDemo}
            onOpenSettings={onOpenSettings}
            onClearChat={handleClearChat}
            onCloseDrawer={() => setMobileOpen(false)}
          />
          <UserAccountMenu
            state={state}
            userProfile={userProfile}
            activeMemberId={activeMemberId}
            memberRole={memberRole}
            myRooms={myRooms}
            isReadOnlyDemo={isReadOnlyDemo}
            isDemoMode={isDemo}
            onSwitchRoom={onSwitchRoom}
            onOpenRoomHub={onOpenRoomHub}
            onUpdateProfileName={onUpdateProfileName}
            onSignOut={onSignOut}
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
        {/* Responsive top bar: visible on mobile (< lg), when desktop sidebar is collapsed, or for Admins/Demo */}
        <header
          className={`flex min-h-[52px] shrink-0 items-start justify-between gap-2 bg-transparent px-3.5 py-2 sm:px-5 ${
            sidebarOpen && !isAdmin && !isDemo && !isReadOnlyDemo && demoOffsetDays === 0 ? "lg:hidden" : ""
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5 pt-0.5">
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

          {(isAdmin || isDemo || isReadOnlyDemo) && (
            <div className="ml-auto flex shrink-0 flex-col items-end gap-1">
              {isAdmin && (
                <div className="flex shrink-0 items-center gap-2">
                  {demoOffsetDays !== 0 && (
                    <span
                      role="status"
                      className="rp inline-flex shrink-0 items-center gap-1.5 rounded-full border border-amber-500/35 bg-warn-soft px-3 py-1 text-[11.5px] font-semibold text-warn"
                    >
                      <CalendarClock size={13} />
                      {lang === "en"
                        ? `Demo Mode · ${demoOffsetDays > 0 ? `+${demoOffsetDays}` : demoOffsetDays}d`
                        : `Mode Demo · ${demoOffsetDays > 0 ? `+${demoOffsetDays}` : demoOffsetDays} hari`}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => setClockPopoverOpen((v) => !v)}
                    aria-expanded={clockPopoverOpen}
                    aria-haspopup="dialog"
                    aria-label={tr(lang, "Buka Kontrol Waktu Demo", "Toggle Demo Time Controls")}
                    title={tr(lang, "Kontrol Waktu Demo (Geser hari)", "Demo Time Controls (Shift days)")}
                    className={`icon-badge h-8 gap-1.5 px-2.5 text-[11.5px] font-medium transition-colors hover:bg-surface2 ${
                      clockPopoverOpen || demoOffsetDays !== 0 ? "text-warn" : "text-muted hover:text-fg"
                    }`}
                  >
                    <Clock size={14} />
                    <span className="hidden sm:inline">{tr(lang, "Waktu Demo", "Demo Time")}</span>
                  </button>
                </div>
              )}

              {(isReadOnlyDemo || isDemo) && (
                <div
                  role="status"
                  className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-[var(--accent)]/35 bg-surface px-2.5 py-0.5 text-[11px] text-muted shadow-xs"
                >
                  <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
                  <span className="truncate font-medium text-fg">
                    {isReadOnlyDemo
                      ? tr(lang, "Mode Demo (Hanya Lihat)", "Read-Only Demo")
                      : tr(lang, "Mode Demo Interaktif (Offline)", "Interactive Demo (Offline)")}
                  </span>
                  <span className="text-subtle" aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={onSignOut}
                    className="shrink-0 font-semibold text-accent hover:underline"
                  >
                    {tr(lang, "Masuk / Daftar", "Sign In")}
                  </button>
                </div>
              )}
            </div>
          )}
        </header>

        <div className="relative flex min-h-0 flex-1 flex-col">
          {/* Non-modal Draggable Top-Right Floating Demo Time-Travel Popover (Admin only) */}
          {isAdmin && clockPopoverOpen && (
            <DemoClockPopover
              todayStr={todayStr}
              demoOffsetDays={demoOffsetDays}
              onClose={() => setClockPopoverOpen(false)}
            />
          )}

          <ChatPanel
            state={state}
            activeMemberId={activeMemberId}
            memberRole={memberRole}
            now={now}
            thinking={thinking}
            dateTransitioning={dateTransitioning}
            sitrepKey={`${todayStr}-${dateShiftSeq}`}
            readOnly={isReadOnlyDemo}
            onSend={handleSend}
            onOpenCalendar={() => setModal("calendar")}
            onOpenSettings={onOpenSettings}
          />
        </div>
      </div>

      {modal === "manual" && !isReadOnlyDemo && (
        <ManualModal
          key={manualPrefill ? JSON.stringify(manualPrefill) : "empty"}
          state={state}
          activeMemberId={activeMemberId}
          memberRole={memberRole}
          prefill={manualPrefill}
          onClose={() => {
            setManualPrefill(null);
            setModal(null);
          }}
        />
      )}
      {modal === "sejarah" && (
        <SejarahModal
          state={state}
          activeMemberId={activeMemberId}
          memberRole={memberRole}
          isReadOnlyDemo={isReadOnlyDemo}
          now={now}
          onClose={() => setModal(null)}
          onOpenBudgetChart={handleOpenBudgetAnalytics}
        />
      )}
      {modal === "analytics" && (
        <BudgetAnalyticsModal
          state={state}
          now={now}
          activeTab={analyticsTab}
          onTabChange={setAnalyticsTab}
          onClose={() => setModal(null)}
          onSendBudgetToChat={isReadOnlyDemo ? undefined : handleSendBudgetToChat}
          onSendResponsibilityToChat={isReadOnlyDemo ? undefined : handleSendResponsibilityToChat}
        />
      )}
      {modal === "calendar" && (
        <CalendarModal
          state={state}
          activeMemberId={activeMemberId}
          memberRole={memberRole}
          isReadOnlyDemo={isReadOnlyDemo}
          now={now}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "patungan" && (
        <PatunganModal
          state={state}
          activeMemberId={activeMemberId}
          memberRole={memberRole}
          isReadOnlyDemo={isReadOnlyDemo}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "chores" && (
        <ChoresModal
          state={state}
          activeMemberId={activeMemberId}
          memberRole={memberRole}
          isReadOnlyDemo={isReadOnlyDemo}
          now={now}
          onClose={() => setModal(null)}
        />
      )}
    </div>
  );
}
