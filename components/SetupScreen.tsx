"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  Accessibility,
  AlertTriangle,
  ArrowLeft,
  BadgeCheck,
  Bell,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Compass,
  Droplets,
  Eye,
  ImageUp,
  Leaf,
  ListChecks,
  Loader2,
  Lock,
  Moon,
  OctagonAlert,
  Package,
  PieChart,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  ShoppingBasket,
  SlidersHorizontal,
  SprayCan,
  Sun,
  Tag,
  Trash2,
  Users,
  Volume2,
  VolumeX,
  Wallet,
  Zap,
} from "lucide-react";
import { Avatar, BrandMark, Logo, Modal, Toggle } from "./ui";
import BudgetAnalyticsModal from "./BudgetAnalyticsModal";
import RoomInvitesPanel from "./RoomInvitesPanel";
import {
  getA11yServerSnapshot,
  getA11ySnapshot,
  isSpeechSynthesisSupported,
  stopSpeaking,
  subscribeA11y,
  updateA11y,
  type TextScale,
} from "@/lib/a11y";
import { removeMemberFromRoom, setAway, transferAdmin } from "@/lib/actions";
import { computeConsumptionAnalytics } from "@/lib/analytics";
import { getCurrentAccessToken } from "@/lib/auth";
import { CATEGORIES, DEFAULT_DEMO_MONTHLY_BUDGET, budgetSnapshot, categoryTotals } from "@/lib/budget";
import { getEffectiveNow, getOffsetDays, getServerOffsetDays, subscribeClock } from "@/lib/clock";
import { formatRp, parseRupiahInput, uid } from "@/lib/format";
import { categoryLabel, roomTypeLabel, tr, useLang } from "@/lib/i18n";
import { compressImage } from "@/lib/image";
import { MEMBER_COLOR_OPTIONS, memberNameColorClass } from "@/lib/memberColors";
import { deleteRoom, fetchRoomByCode, removeRoomMemberRpc, transferRoomAdminRpc } from "@/lib/roomSync";
import {
  INTERVAL_PRESETS,
  SHIFT_PRESETS,
  STARTER_CHORES,
  buildNextChoreTurnAssignment,
  buildSchedulePreview,
  choreCostLabel,
  clampDays,
  distributeChoresRoundRobin,
  getEffectiveAssignee,
  getLocalDateStr,
  getValidOrder,
} from "@/lib/rotation";
import { setLocalSession, setState, toggleTheme, updateState } from "@/lib/storage";
import {
  getCurrentTutorialStep,
  getTutorialServerSnapshot,
  getTutorialSnapshot,
  setTutorialPreviewReady,
  startTutorial,
  subscribeTutorial,
} from "@/lib/tutorial";
import { type GenerateSetupResponse, parseSetupPromptLocally } from "@/lib/setupParser";
import type { AppState, Category, Chore, ChoreMode, Member, Qris, RoomType } from "@/lib/types";

type SettingsTab = "umum" | "penghuni" | "tugas" | "budget" | "aksesibilitas";

const AI_SETUP_EXAMPLES = [
  "Buang sampah piket 7 hari, sapu & pel tiap 3 hari, beli galon 20rb & token listrik 100rb, budget 500rb, wajib bukti struk",
  "Bersihkan kamar mandi tiap 5 hari, piket dapur 7 hari, beli galon 20rb dan gas 22rb, tanpa batas budget",
  "Buang sampah piket 3 hari, sapu ruang tengah tiap 2 hari, isi ulang galon 20rb, bukti transaksi opsional",
];

const ROOM_TYPES: RoomType[] = ["Asrama", "Kost", "Kontrakan", "Apartemen"];

const TABS: { id: SettingsTab; label: string; enLabel: string; icon: React.ReactNode }[] = [
  { id: "umum", label: "Umum", enLabel: "General", icon: <SlidersHorizontal size={16} /> },
  { id: "penghuni", label: "Penghuni", enLabel: "Roommates", icon: <Users size={16} /> },
  { id: "tugas", label: "Tugas & Giliran", enLabel: "Tasks & Turns", icon: <ListChecks size={16} /> },
  { id: "budget", label: "Konsumsi", enLabel: "Consumption", icon: <Wallet size={16} /> },
  { id: "aksesibilitas", label: "Aksesibilitas", enLabel: "Accessibility", icon: <Accessibility size={16} /> },
];

const SCALES: { value: TextScale; label: string; pct: string }[] = [
  { value: "normal", label: "Normal", pct: "100%" },
  { value: "large", label: "Besar", pct: "115%" },
  { value: "extra", label: "Ekstra", pct: "128%" },
];

const CAT_ICON: Record<Category, React.ReactNode> = {
  Air: <Droplets size={15} />,
  Listrik: <Zap size={15} />,
  Pangan: <ShoppingBasket size={15} />,
  Kebersihan: <SprayCan size={15} />,
  Amenitas: <Package size={15} />,
  Lainnya: <Tag size={15} />,
};

const emptySub = () => () => {};

function patchMember(s: AppState, id: string, patch: Partial<Member>): AppState {
  return { ...s, members: s.members.map((m) => (m.id === id ? { ...m, ...patch } : m)) };
}
function patchChore(s: AppState, id: string, patch: Partial<Chore>): AppState {
  return { ...s, chores: s.chores.map((c) => (c.id === id ? { ...c, ...patch } : c)) };
}

export default function SetupScreen({
  state,
  activeMemberId,
  userId = null,
  memberRole,
  isReadOnlyDemo = false,
  isDemoMode = false,
  isOnboarding,
  initialTab = "umum",
  createdBanner = false,
  onDone,
  onGoHome,
  onAdminTransferred,
  onBeforeDeleteRoom,
  onDeleteRoomSuccess,
  onDeleteRoomCancel,
}: {
  state: AppState;
  activeMemberId: string | null;
  userId?: string | null;
  memberRole?: "admin" | "member";
  isReadOnlyDemo?: boolean;
  isDemoMode?: boolean;
  isOnboarding: boolean;
  initialTab?: SettingsTab;
  createdBanner?: boolean;
  onDone: () => void;
  onGoHome: () => void;
  onAdminTransferred?: (targetMemberId: string) => void | Promise<void>;
  onBeforeDeleteRoom?: (roomCode: string) => void;
  onDeleteRoomSuccess?: (roomCode: string) => void;
  onDeleteRoomCancel?: () => void;
}) {
  const lang = useLang();
  const { room, members, chores } = state;
  const isDemo = isDemoMode || state.isDemo;
  // Trusted role comes from public.room_members (never editable client state)
  const isAdmin =
    !isReadOnlyDemo && (memberRole ? memberRole === "admin" : !!activeMemberId && activeMemberId === state.adminMemberId);
  const rawOffsetDays = useSyncExternalStore(subscribeClock, getOffsetDays, getServerOffsetDays);
  const demoOffsetDays = isAdmin ? rawOffsetDays : 0;
  const [baseNowMs] = useState(() => Date.now());
  const now = baseNowMs + demoOffsetDays * 86_400_000;
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [busy, setBusy] = useState<string | null>(null);
  const [viewing, setViewing] = useState<Member | null>(null);
  const [qrisError, setQrisError] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<string[]>([]);
  const [budgetDraft, setBudgetDraft] = useState(room.budget);
  const [budgetSaved, setBudgetSaved] = useState(false);
  const [setupMode, setSetupMode] = useState<"ai" | "manual">("ai");
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiMessages, setAiMessages] = useState<Array<{ role: "user" | "assistant"; content: string }>>([]);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState("");
  const [aiLastFailedPrompt, setAiLastFailedPrompt] = useState<string | null>(null);
  const [aiPreview, setAiPreview] = useState<GenerateSetupResponse | null>(null);
  const [aiApplied, setAiApplied] = useState(false);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deletingRoom, setDeletingRoom] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [transferringAdmin, setTransferringAdmin] = useState(false);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const fileRefs = useRef<Record<string, HTMLInputElement | null>>({});

  const a11y = useSyncExternalStore(subscribeA11y, getA11ySnapshot, getA11yServerSnapshot);
  const ttsSupported = useSyncExternalStore(emptySub, isSpeechSynthesisSupported, () => false);
  const tutorial = useSyncExternalStore(subscribeTutorial, getTutorialSnapshot, getTutorialServerSnapshot);

  // Sync SetupScreen tab & AI mode automatically as the guided tutorial advances
  useEffect(() => {
    const step = getCurrentTutorialStep(tutorial);
    if (!step || step.screen !== "setup") return;
    const raf = window.requestAnimationFrame(() => {
      if (step.setupTab) setTab(step.setupTab);
      if (step.setupMode) setSetupMode(step.setupMode);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [tutorial]);

  // Notify guided tutorial whenever Mode AI preview becomes ready (auto-advances to setup-preview)
  const hasReadyPreview = Boolean(aiPreview?.status === "ready" && aiPreview.tasks && aiPreview.tasks.length > 0);
  useEffect(() => {
    setTutorialPreviewReady(hasReadyPreview);
  }, [hasReadyPreview]);

  const canEditRoom = !isReadOnlyDemo && (isOnboarding || isAdmin);
  const adminMember = members.find((m) => m.id === state.adminMemberId) ?? members[0] ?? null;
  const expectedRoomName = room.name.trim() || state.roomCode;

  const lastAiMessage = aiMessages[aiMessages.length - 1];
  const isAwaitingClarification = lastAiMessage?.role === "assistant" && !aiPreview;

  async function handleGenerateSetup(overridePrompt?: string) {
    if (!canEditRoom || aiBusy) return;
    const text = (overridePrompt ?? aiPrompt).trim();
    if (!text) return;

    const prevMessages = aiMessages;
    const nextMessages: Array<{ role: "user" | "assistant"; content: string }> = [
      ...prevMessages,
      { role: "user", content: text },
    ];
    setAiMessages(nextMessages);
    setAiPrompt("");
    setAiError("");
    setAiLastFailedPrompt(null);
    setAiApplied(false);
    setAiBusy(true);

    try {
      if (isDemo) {
        await new Promise((resolve) => window.setTimeout(resolve, 400));
        const localData = parseSetupPromptLocally(
          nextMessages,
          members,
          lang,
          getEffectiveNow(isAdmin),
          DEFAULT_DEMO_MONTHLY_BUDGET,
        );
        if (localData && localData.status === "ready" && localData.tasks?.length) {
          setAiPreview(localData);
          setAiMessages([
            ...nextMessages,
            {
              role: "assistant",
              content:
                localData.summary ||
                tr(
                  lang,
                  `Siap — ${localData.tasks.length} tugas sudah disusun dengan pembagian giliran awal yang merata (Mode Demo offline).`,
                  `Ready — ${localData.tasks.length} tasks built with equal starting turns (offline Demo Mode).`,
                ),
            },
          ]);
        } else {
          const question = tr(
            lang,
            "Tugas apa saja yang ingin diatur? Misalnya: Buang sampah piket 7 hari, sapu & pel tiap 3 hari, beli galon 20rb & token listrik 100rb.",
            "Which tasks would you like to schedule? e.g., Trash shift 7 days, sweep & mop every 3 days, buy water 20k & electricity token 100k.",
          );
          setAiPreview(null);
          setAiMessages([...nextMessages, { role: "assistant", content: question }]);
        }
        return;
      }

      const accessToken = await getCurrentAccessToken();
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
      const res = await fetch("/api/generate-setup", {
        method: "POST",
        headers,
        body: JSON.stringify({
          roomCode: state.roomCode,
          stateVersion: state.stateVersion,
          roomName: room.name,
          roomType: room.type,
          members,
          currentTasks: chores,
          messages: nextMessages,
          lang,
        }),
      });
      const data = (await res.json()) as GenerateSetupResponse & { error?: string };
      if (!res.ok) {
        setAiMessages(prevMessages);
        setAiPrompt(text);
        setAiLastFailedPrompt(text);
        setAiError(data.error || "Gagal memproses rencana kamar. Coba lagi.");
        return;
      }

      if (data.status === "needs_clarification" && data.question) {
        setAiPreview(null);
        setAiMessages([...nextMessages, { role: "assistant", content: data.question }]);
      } else if (data.status === "ready" && data.tasks?.length) {
        setAiPreview(data);
        setAiMessages([
          ...nextMessages,
          {
            role: "assistant",
            content:
              data.summary ||
              `Siap — ${data.tasks.length} tugas sudah disusun dengan pembagian giliran awal yang merata.`,
          },
        ]);
      } else {
        setAiMessages(prevMessages);
        setAiPrompt(text);
        setAiLastFailedPrompt(text);
        setAiError("AI belum bisa menyusun daftar tugas. Coba sebutkan minimal satu tugas dan jadwalnya.");
      }
    } catch {
      setAiMessages(prevMessages);
      setAiPrompt(text);
      setAiLastFailedPrompt(text);
      setAiError("Koneksi terputus saat menghubungi AI. Coba lagi atau atur lewat Mode Manual.");
    } finally {
      setAiBusy(false);
    }
  }

  function resetAiSetup() {
    setAiPrompt("");
    setAiMessages([]);
    setAiPreview(null);
    setAiError("");
    setAiLastFailedPrompt(null);
    setAiApplied(false);
  }

  function applyGeneratedSetup(switchToManual: boolean) {
    if (!canEditRoom || !aiPreview?.tasks?.length) return;
    const nextChores: Chore[] = aiPreview.tasks.map((t) => ({
      id: uid(),
      name: t.name,
      mode: t.mode,
      durationDays: t.durationDays,
      intervalDays: t.intervalDays,
      cost: t.cost,
      category: t.category,
      rotationOrder: t.rotationOrder,
      currentAssigneeId: t.currentAssigneeId,
      periodStartDate: t.periodStartDate,
      isPatungan: false,
    }));

    updateState((s) => {
      const nextRoom = { ...s.room };
      if (typeof aiPreview.monthlyBudget === "number") {
        nextRoom.budgetEnabled = true;
        nextRoom.budget = aiPreview.monthlyBudget > 0 ? aiPreview.monthlyBudget : 0;
      }
      if (typeof aiPreview.requireProof === "boolean") {
        nextRoom.requireTransactionProof = aiPreview.requireProof;
      }
      return {
        ...s,
        room: nextRoom,
        chores: distributeChoresRoundRobin(nextChores, s.members),
      };
    });

    if (typeof aiPreview.monthlyBudget === "number" && aiPreview.monthlyBudget > 0) {
      setBudgetDraft(aiPreview.monthlyBudget);
    }
    setAiApplied(true);
    if (switchToManual) {
      setSetupMode("manual");
    }
  }

  async function removeMember(m: Member) {
    if (!canEditRoom) return;
    if (m.id === state.adminMemberId) {
      setErrors([`${m.name} adalah Admin Kamar. Pindahkan peran Admin terlebih dahulu sebelum menghapus.`]);
      return;
    }
    if (state.expenses.some((e) => e.paidBy === m.id || e.shares?.some((sh) => sh.memberId === m.id))) {
      setErrors([`${m.name} sudah punya catatan di Sejarah. Aktifkan "Sedang Pergi" saja agar catatan tetap utuh.`]);
      return;
    }
    setErrors([]);
    if (!isDemo) {
      const rpcRes = await removeRoomMemberRpc(state.roomCode, m.id);
      if (!rpcRes.ok) {
        setErrors([rpcRes.error ?? "Gagal menghapus anggota kamar."]);
        return;
      }
    }
    updateState((s) => removeMemberFromRoom(s, m.id));
  }

  async function handleTransferAdmin(m: Member) {
    if (!canEditRoom || transferringAdmin || m.id === state.adminMemberId) return;
    if (
      window.confirm(
        `Serahkan hak Admin ke ${m.name}? Kamu akan kehilangan akses untuk mengubah pengaturan kamar.`,
      )
    ) {
      setErrors([]);
      if (!isDemo) {
        setTransferringAdmin(true);
        try {
          const rpcRes = await transferRoomAdminRpc(state.roomCode, m.id);
          if (!rpcRes.ok) {
            setErrors([rpcRes.error ?? "Gagal memindahkan peran Admin."]);
            return;
          }
          // Apply updated room state locally without pushing back to Supabase
          // (transfer_room_admin already updated rooms.state and bumped stateVersion).
          const fresh = await fetchRoomByCode(state.roomCode);
          if (fresh) {
            setState(fresh, { pushRemote: false });
          } else {
            setState(
              {
                ...transferAdmin(state, m.id),
                stateVersion: (state.stateVersion || 1) + 1,
              },
              { pushRemote: false },
            );
          }
          await onAdminTransferred?.(m.id);
        } finally {
          setTransferringAdmin(false);
        }
        return;
      }
      updateState((s) => transferAdmin(s, m.id));
    }
  }

  async function onQris(m: Member, file: File) {
    if (!canEditRoom) return;
    setBusy(m.id);
    setQrisError((e) => ({ ...e, [m.id]: "" }));
    try {
      const { dataUrl, hash } = await compressImage(file, 360, 0.72);
      const preview: Qris = { image: dataUrl, accountName: m.name, hash, verified: false };
      updateState((s) => patchMember(s, m.id, { qris: preview }));
      if (isDemo) {
        await new Promise((resolve) => window.setTimeout(resolve, 400));
        updateState((s) =>
          patchMember(s, m.id, {
            qris: { ...preview, verified: true, accountName: m.name },
          }),
        );
        return;
      }
      try {
        const accessToken = await getCurrentAccessToken();
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
        const res = await fetch("/api/verify-qris", {
          method: "POST",
          headers,
          body: JSON.stringify({ image: dataUrl, hash, memberName: m.name }),
        });
        const json = (await res.json()) as { verified: boolean; accountName?: string; message?: string };
        if (json.verified) {
          updateState((s) =>
            patchMember(s, m.id, {
              qris: { ...preview, verified: true, accountName: json.accountName ?? m.name },
            }),
          );
        } else {
          setQrisError((e) => ({ ...e, [m.id]: json.message ?? "Verifikasi gagal" }));
        }
      } catch {
        setQrisError((e) => ({ ...e, [m.id]: "Verifikasi belum tersedia, pratinjau tetap disimpan." }));
      }
    } catch {
      setQrisError((e) => ({ ...e, [m.id]: "Gambar tidak bisa diproses. Coba file lain." }));
    } finally {
      setBusy(null);
    }
  }

  async function handleConfirmDeleteRoom(e: React.FormEvent) {
    e.preventDefault();
    if (!isAdmin || isReadOnlyDemo || deletingRoom) return;
    if (deleteConfirmText.trim() !== expectedRoomName) return;
    setDeletingRoom(true);
    setDeleteError("");
    onBeforeDeleteRoom?.(state.roomCode);
    const res = await deleteRoom(state.roomCode);
    if (!res.ok) {
      onDeleteRoomCancel?.();
      setDeleteError(res.error ?? tr(lang, "Gagal menghapus kamar.", "Failed to delete room."));
      setDeletingRoom(false);
      return;
    }
    setLocalSession(null);
    setState(null, { pushRemote: false });
    setDeleteModalOpen(false);
    setDeletingRoom(false);
    onDeleteRoomSuccess?.(state.roomCode);
  }

  function addChore(
    name = "Tugas baru",
    mode: ChoreMode = "shift",
    durationDays = 7,
    intervalDays = 1,
    cost = 0,
    category: Category = "Kebersihan",
  ) {
    if (!canEditRoom) return;
    const nowDate = getEffectiveNow(isAdmin);
    const todayStr = getLocalDateStr(nowDate);
    updateState((s) => {
      const { rotationOrder, currentAssigneeId } = buildNextChoreTurnAssignment(s.chores, s.members, nowDate);
      return {
        ...s,
        chores: [
          ...s.chores,
          {
            id: uid(),
            name,
            mode,
            rotationOrder,
            durationDays: clampDays(durationDays, 7),
            periodStartDate: todayStr,
            intervalDays: clampDays(intervalDays, 1),
            currentAssigneeId,
            cost,
            category,
            isPatungan: false,
          },
        ],
      };
    });
  }

  function switchChoreMode(c: Chore, nextMode: ChoreMode) {
    if (!canEditRoom) return;
    const todayStr = getLocalDateStr(getEffectiveNow(isAdmin));
    updateState((s) => {
      const order = getValidOrder(c, s.members);
      const firstActive = order.find((id) => s.members.some((m) => m.id === id && !m.away)) ?? order[0] ?? "";
      if (nextMode === "shift") {
        return patchChore(s, c.id, {
          mode: "shift",
          durationDays: clampDays(c.durationDays, 7),
          periodStartDate: todayStr,
          periodOverride: undefined,
          rotationOrder: order,
          currentAssigneeId: c.currentAssigneeId || firstActive,
        });
      }
      if (nextMode === "interval") {
        return patchChore(s, c.id, {
          mode: "interval",
          intervalDays: clampDays(c.intervalDays, 1),
          periodOverride: undefined,
          rotationOrder: order,
          currentAssigneeId: c.currentAssigneeId || firstActive,
        });
      }
      return patchChore(s, c.id, {
        mode: "event",
        periodOverride: undefined,
        rotationOrder: order,
        currentAssigneeId: c.currentAssigneeId || firstActive,
      });
    });
  }

  function updateShiftDuration(c: Chore, nextDays: number) {
    if (!canEditRoom) return;
    const todayStr = getLocalDateStr(getEffectiveNow(isAdmin));
    updateState((s) =>
      patchChore(s, c.id, {
        durationDays: clampDays(nextDays, 7),
        periodStartDate: todayStr,
        periodOverride: undefined,
      }),
    );
  }

  function moveInRotation(c: Chore, index: number, delta: -1 | 1) {
    if (!canEditRoom) return;
    const target = index + delta;
    const todayStr = getLocalDateStr(getEffectiveNow(isAdmin));
    updateState((s) => {
      const order = [...getValidOrder(c, s.members)];
      if (target < 0 || target >= order.length) return s;
      const tmp = order[index];
      order[index] = order[target];
      order[target] = tmp;

      if (c.mode === "shift") {
        // Re-anchor to today and clear override so #1 starts cleanly today for the full duration
        return patchChore(s, c.id, {
          rotationOrder: order,
          periodStartDate: todayStr,
          periodOverride: undefined,
        });
      }
      return patchChore(s, c.id, { rotationOrder: order });
    });
  }

  function saveBudget() {
    if (!canEditRoom) return;
    updateState((s) => ({ ...s, room: { ...s.room, budget: budgetDraft } }));
    setBudgetSaved(true);
    window.setTimeout(() => setBudgetSaved(false), 1800);
  }

  const suggestions = STARTER_CHORES[room.type].filter(
    (sug) => !chores.some((c) => c.name.trim().toLowerCase() === sug.name.toLowerCase()),
  );

  function saveAndReturn() {
    if (!canEditRoom) {
      onDone();
      return;
    }
    const errs: string[] = [];
    if (!room.name.trim()) errs.push("Isi nama kamar di bagian Umum.");
    if (members.length < 2) errs.push("Tambahkan minimal dua penghuni di bagian Penghuni.");
    if (members.length > 0 && members.every((m) => m.away)) {
      errs.push("Minimal satu penghuni harus aktif (tidak sedang pergi).");
    }
    if (chores.some((c) => !c.name.trim())) errs.push("Ada tugas yang belum diberi nama di Daftar Tugas.");
    setErrors(errs);
    if (errs.length > 0) {
      if (!room.name.trim()) setTab("umum");
      else if (members.length < 2 || members.every((m) => m.away)) setTab("penghuni");
      else setTab("tugas");
      return;
    }
    onDone();
  }

  const patchRoom = (p: Partial<AppState["room"]>) => {
    if (!canEditRoom) return;
    updateState((s) => ({ ...s, room: { ...s.room, ...p } }));
  };

  const patchMemberSafe = (id: string, patch: Partial<Member>) => {
    if (!canEditRoom) return;
    updateState((s) => patchMember(s, id, patch));
  };

  const patchChoreSafe = (id: string, patch: Partial<Chore>) => {
    if (!canEditRoom) return;
    updateState((s) => patchChore(s, id, patch));
  };

  const nowDate = new Date(now);
  const bSnap = budgetSnapshot(state.expenses, room.budget, now);
  const catTotals = categoryTotals(state.expenses, now);
  const isOverBudget = room.budget > 0 && bSnap.total > room.budget;
  const clampedPct = Math.max(0, Math.min(100, bSnap.pct));
  const budgetMeta = {
    aman: { grad: "from-emerald-500 to-teal-500", cls: "bg-ok-soft text-ok", label: tr(lang, "Aman", "On Track"), Icon: CheckCircle2 },
    hampir: { grad: "from-amber-400 to-orange-500", cls: "bg-warn-soft text-warn", label: tr(lang, "Hampir Penuh", "Almost Full"), Icon: AlertTriangle },
    lewat: { grad: "from-rose-500 to-red-600", cls: "bg-bad-soft text-bad", label: tr(lang, "Melebihi Batas", "Over Budget"), Icon: OctagonAlert },
  }[bSnap.status];

  return (
    <div className="app-canvas flex h-dvh flex-col overflow-hidden">
      {/* Top Bar */}
      <header className="glass shrink-0 border-x-0 border-t-0">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={onGoHome}
              className="flex shrink-0 items-center gap-2 rounded-full"
              aria-label="Kembali ke halaman Masuk"
            >
              <Logo size={32} />
            </button>
            <div className="min-w-0">
              <h1 className="title-soft truncate text-base font-semibold leading-tight">
                {tr(lang, "Pengaturan Kamar", "Room Settings")}
              </h1>
              <p className="truncate text-xs text-subtle">
                {room.name.trim() || "Kamar Baru"}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {demoOffsetDays !== 0 && (
              <span
                role="status"
                className="rp hidden items-center gap-1 rounded-full border border-amber-500/35 bg-warn-soft px-2.5 py-1 text-[11px] font-semibold text-warn sm:inline-flex"
              >
                <CalendarClock size={12} />
                {lang === "en"
                  ? `Demo Mode · ${demoOffsetDays > 0 ? `+${demoOffsetDays}` : demoOffsetDays}d`
                  : `Mode Demo · ${demoOffsetDays > 0 ? `+${demoOffsetDays}` : demoOffsetDays} hari`}
              </span>
            )}
            <button
              type="button"
              className="btn btn-secondary btn-icon btn-sm"
              onClick={toggleTheme}
              aria-label="Ganti tema terang atau gelap"
              title="Ganti tema terang atau gelap"
            >
              <Sun size={16} className="hidden dark:block" />
              <Moon size={16} className="dark:hidden" />
            </button>
            {isOnboarding ? (
              <button type="button" className="btn btn-primary btn-sm" onClick={saveAndReturn}>
                Simpan &amp; Mulai
              </button>
            ) : (
              <button type="button" className="btn btn-secondary btn-sm" onClick={saveAndReturn}>
                <ArrowLeft size={15} />
                <span className="hidden sm:inline">{tr(lang, "Kembali ke Asisten", "Back to Assistant")}</span>
                <span className="sm:hidden">{tr(lang, "Asisten", "Assistant")}</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Mobile horizontal pill tabs */}
      <div className="sidebar-surface shrink-0 border-b border-line md:hidden">
        <div
          className="no-scrollbar flex gap-1.5 overflow-x-auto px-4 py-2.5"
          role="tablist"
          aria-label="Kategori Pengaturan"
        >
          {TABS.map((t) => {
            const active = tab === t.id;
            const tutId =
              t.id === "umum"
                ? "tab-umum"
                : t.id === "penghuni"
                  ? "tab-penghuni"
                  : t.id === "budget"
                    ? "tab-budget"
                    : undefined;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                data-tutorial={tutId}
                aria-selected={active}
                onClick={() => setTab(t.id)}
                className={`btn btn-sm shrink-0 rounded-full ${active ? "btn-primary" : "btn-ghost"}`}
              >
                {t.icon}
                {lang === "en" ? t.enLabel : t.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main 2-pane body */}
      <div className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 overflow-hidden">
        {/* Desktop left category sidebar (210px) */}
        <aside
          className="sidebar-surface hidden w-[210px] shrink-0 overflow-y-auto border-r border-sidebar-line py-6 pl-4 pr-3 md:block"
          aria-label="Kategori Pengaturan"
        >
          <nav className="flex flex-col gap-1" role="tablist" aria-orientation="vertical">
            {TABS.map((t) => {
              const active = tab === t.id;
              const tutId =
                t.id === "umum"
                  ? "tab-umum"
                  : t.id === "penghuni"
                    ? "tab-penghuni"
                    : t.id === "budget"
                      ? "tab-budget"
                      : undefined;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  data-tutorial={tutId}
                  aria-selected={active}
                  onClick={() => setTab(t.id)}
                  className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13.5px] font-medium transition-colors ${
                    active
                      ? "bg-surface2 text-fg ring-1 ring-inset ring-[var(--line)]"
                      : "text-muted hover:bg-surface2 hover:text-fg"
                  }`}
                >
                  <span className={active ? "text-accent" : "text-subtle"}>{t.icon}</span>
                  <span>{lang === "en" ? t.enLabel : t.label}</span>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* Right scrollable content panel */}
        <main className="min-h-0 min-w-0 flex-1 overflow-y-auto px-4 py-6 sm:px-8">
          <div className="max-w-2xl">
            {createdBanner && (
              <div
                role="status"
                className="animate-rise mb-5 flex items-start gap-2.5 rounded-2xl border border-[var(--accent)]/30 bg-accent-soft px-4 py-3 text-[13px] text-fg"
              >
                <BrandMark size={16} className="mt-0.5" />
                <p>
                  {tr(
                    lang,
                    "Kamar berhasil dibuat — atur tugas, giliran, dan aturan kamar terlebih dahulu.",
                    "Room created — set up your tasks, turns, and room rules first.",
                  )}
                </p>
              </div>
            )}

            {!canEditRoom && tab !== "aksesibilitas" && (
              <div
                role="status"
                className="animate-rise mb-5 flex items-start gap-2.5 rounded-2xl border border-line bg-surface2 px-4 py-3 text-[13px] text-muted"
              >
                <Lock size={15} className="mt-0.5 shrink-0 text-subtle" />
                <p>
                  <strong className="font-medium text-fg">Mode Hanya Lihat</strong> — Hanya Admin Kamar (
                  {adminMember?.name ?? "Admin"}) yang dapat mengubah pengaturan kamar.
                </p>
              </div>
            )}

            {errors.length > 0 && (
              <div role="alert" className="animate-rise mb-5 rounded-2xl bg-bad-soft p-4 text-sm text-bad">
                {errors.map((e) => (
                  <p key={e} className="flex items-start gap-2">
                    <CircleAlert size={16} className="mt-0.5 shrink-0" />
                    {e}
                  </p>
                ))}
              </div>
            )}

            {/* 1. UMUM */}
            {tab === "umum" && (
              <section className="animate-rise" aria-label={tr(lang, "Pengaturan Umum", "General Settings")}>
                <div className="border-b border-line pb-4">
                  <h2 className="title-soft text-lg font-semibold">{tr(lang, "Umum", "General")}</h2>
                  <p className="mt-0.5 text-sm text-muted">
                    {tr(lang, "Identitas dasar dan aturan umum kamar.", "Basic room identity and household rules.")}
                  </p>
                </div>

                <div className="divide-y divide-[var(--line)]">
                  <div className="flex flex-col gap-3 py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                    <div className="min-w-0">
                      <label htmlFor="room-name" className="block text-sm font-medium text-fg">
                        {tr(lang, "Nama Kamar", "Room Name")}
                      </label>
                      <p className="mt-0.5 text-xs text-subtle">
                        {tr(lang, "Ditampilkan di bilah samping dan sapaan asisten.", "Shown in the sidebar and assistant greeting.")}
                      </p>
                    </div>
                    <input
                      id="room-name"
                      className={`input sm:w-64 ${!canEditRoom ? "cursor-not-allowed opacity-70" : ""}`}
                      placeholder={tr(lang, "Contoh: Kos Melati 2B", "e.g., Room 2B")}
                      value={room.name}
                      disabled={!canEditRoom}
                      onChange={(e) => patchRoom({ name: e.target.value })}
                    />
                  </div>

                  {/* Optional Room Description */}
                  <div className="flex flex-col gap-3 py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                    <div className="min-w-0">
                      <label htmlFor="room-desc" className="block text-sm font-medium text-fg">
                        {tr(lang, "Deskripsi Kamar (Opsional)", "Room Description (Optional)")}
                      </label>
                      <p className="mt-0.5 text-xs text-subtle">
                        {tr(
                          lang,
                          "Catatan singkat tentang kamar. Akses penghuni baru kini dikelola lewat Undangan Privat di tab Penghuni.",
                          "Short note about your room. New roommates join via Private Invitations in the Roommates tab.",
                        )}
                      </p>
                    </div>
                    <input
                      id="room-desc"
                      className={`input sm:w-64 ${!canEditRoom ? "cursor-not-allowed opacity-70" : ""}`}
                      placeholder={tr(lang, "Contoh: Lantai 2, 4 penghuni", "e.g., 2nd floor, 4 roommates")}
                      value={room.description ?? ""}
                      disabled={!canEditRoom}
                      onChange={(e) => patchRoom({ description: e.target.value })}
                    />
                  </div>

                  <div className="flex flex-col gap-3 py-5">
                    <div>
                      <p className="text-sm font-medium text-fg">{tr(lang, "Jenis Hunian", "Housing Type")}</p>
                      <p className="mt-0.5 text-xs text-subtle">
                        {tr(
                          lang,
                          "Membantu menyediakan contoh tugas awal yang sesuai di tab Tugas & Giliran.",
                          "Helps suggest starter tasks suited to your living setup.",
                        )}
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      {ROOM_TYPES.map((t) => (
                        <button
                          key={t}
                          type="button"
                          disabled={!canEditRoom}
                          onClick={() => patchRoom({ type: t })}
                          aria-pressed={room.type === t}
                          className={`btn btn-sm py-2 ${room.type === t ? "btn-primary" : "btn-secondary"}`}
                        >
                          {roomTypeLabel(t, lang)}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div data-tutorial="umum-reminder" className="flex items-center justify-between gap-4 py-5">
                    <div className="min-w-0">
                      <label htmlFor="remind" className="flex items-center gap-2 text-sm font-medium text-fg">
                        <Bell size={15} className="text-muted" />
                        {tr(lang, "Pengingat Harian", "Daily Reminder")}
                      </label>
                      <p className="mt-0.5 text-xs text-subtle">
                        {tr(lang, "Jam acuan harian untuk piket bergilir.", "Daily reference time for rotating shifts.")}
                      </p>
                    </div>
                    <input
                      id="remind"
                      type="time"
                      disabled={!canEditRoom}
                      className={`input w-32 py-1.5 ${!canEditRoom ? "cursor-not-allowed opacity-70" : ""}`}
                      value={room.reminderTime}
                      onChange={(e) => patchRoom({ reminderTime: e.target.value })}
                    />
                  </div>

                  <div data-tutorial="umum-proof" className="flex items-center justify-between gap-4 py-5">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-fg">
                        {tr(lang, "Wajib bukti transaksi", "Require transaction proof")}
                      </p>
                      <p className="mt-0.5 text-xs text-subtle">
                        {tr(
                          lang,
                          "Jika aktif, setiap catatan pengeluaran atau giliran beli wajib melampirkan foto struk / QRIS.",
                          "When enabled, every expense or paid turn must attach a valid receipt / QRIS photo.",
                        )}
                      </p>
                    </div>
                    <Toggle
                      checked={room.requireTransactionProof}
                      label={tr(lang, "Wajib bukti transaksi", "Require transaction proof")}
                      disabled={!canEditRoom}
                      onChange={(v) => patchRoom({ requireTransactionProof: v })}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 py-5">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-fg">
                        {tr(lang, "Wajib Bukti Transfer (Patungan)", "Require Transfer Proof (Split Bills)")}
                      </p>
                      <p className="mt-0.5 text-xs text-subtle">
                        {tr(
                          lang,
                          "Minta unggah bukti saat menandai lunas pada tagihan patungan opsional.",
                          "Ask for proof upload when marking optional split bills as paid.",
                        )}
                      </p>
                    </div>
                    <Toggle
                      checked={room.requireProof}
                      disabled={!canEditRoom}
                      label={tr(lang, "Wajib Bukti Transfer", "Require Transfer Proof")}
                      onChange={(v) => patchRoom({ requireProof: v })}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-4 py-5">
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 text-sm font-medium text-fg">
                        <Compass size={15} className="text-muted" />
                        {tr(lang, "Panduan Sekamar", "Sekamar Walkthrough")}
                      </p>
                      <p className="mt-0.5 text-xs text-subtle">
                        {tr(
                          lang,
                          "Putar ulang tur singkat cara mengatur tugas, undangan, dan menggunakan asisten.",
                          "Replay the guided tour of task setup, invitations, and the assistant.",
                        )}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setTab("tugas");
                        setSetupMode("ai");
                        resetAiSetup();
                        startTutorial(userId);
                      }}
                      className="btn btn-secondary btn-sm shrink-0"
                    >
                      <Compass size={14} />
                      {tr(lang, "Putar Ulang Tutorial", "Replay Tutorial")}
                    </button>
                  </div>
                </div>

                {isAdmin && !isReadOnlyDemo && !isDemo && !isOnboarding && (
                  <div className="mt-4 rounded-2xl border border-bad/40 bg-bad-soft p-5">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div className="min-w-0 flex-1">
                        <p className="flex items-center gap-1.5 text-sm font-semibold text-bad">
                          <AlertTriangle size={15} />
                          {tr(lang, "Zona Berbahaya", "Danger Zone")}
                        </p>
                        <p className="mt-1 text-xs leading-relaxed text-prose">
                          {tr(
                            lang,
                            "Menghapus kamar bersifat permanen dan tidak bisa dibatalkan. Semua anggota, undangan privat, daftar tugas, pengeluaran, riwayat chat, dan foto struk akan terhapus selamanya.",
                            "Deleting this room is permanent and cannot be undone. All members, private invitations, chores, expenses, chat history, and receipt images will be deleted forever.",
                          )}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteConfirmText("");
                          setDeleteError("");
                          setDeleteModalOpen(true);
                        }}
                        className="btn btn-sm shrink-0 rounded-xl border border-bad/40 bg-bad text-white hover:opacity-90"
                      >
                        <Trash2 size={14} />
                        {tr(lang, "Hapus Kamar & Riwayat", "Delete Room & History")}
                      </button>
                    </div>
                  </div>
                )}
              </section>
            )}

            {/* 2. PENGHUNI */}
            {tab === "penghuni" && (
              <section className="animate-rise" aria-label="Pengaturan Penghuni">
                <div className="border-b border-line pb-4">
                  <h2 className="title-soft text-lg font-semibold">Penghuni</h2>
                  <p className="mt-0.5 text-sm text-muted">
                    Atur penghuni kamar, peran Admin Kamar, status sedang pergi, serta QRIS opsional.
                  </p>
                </div>

                {members.length === 0 ? (
                  <p className="my-5 rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-subtle">
                    Belum ada penghuni. Tambahkan minimal dua orang di bawah.
                  </p>
                ) : (
                  <div className="divide-y divide-[var(--line)]">
                    {members.map((m, i) => {
                      const memberIsAdmin = m.id === state.adminMemberId;
                      const memberNameCls = memberNameColorClass(members, m.id, "text-fg");
                      return (
                        <div key={m.id} className="py-4">
                          <div className="flex flex-wrap items-center gap-3">
                            <Avatar name={m.name} index={i} size={32} />
                            <div className="min-w-0 flex-1 basis-36">
                              <p className={`truncate text-sm font-semibold ${memberNameCls}`}>
                                {m.name}
                              </p>
                              <p className="text-[11px] text-subtle">
                                {m.userId
                                  ? tr(lang, "Akun terverifikasi", "Verified account")
                                  : tr(lang, "Profil lama (belum tertaut akun)", "Legacy member (unclaimed)")}
                              </p>
                            </div>
                            <div className="flex items-center gap-2.5">
                              <span className="text-xs text-muted">Sedang Pergi</span>
                              <Toggle
                                checked={m.away}
                                disabled={!canEditRoom}
                                label={`Sedang Pergi: ${m.name}`}
                                onChange={(v) => {
                                  if (!canEditRoom) return;
                                  updateState((s) => setAway(s, m.id, v, false, getEffectiveNow(isAdmin)));
                                }}
                              />
                              {canEditRoom && !memberIsAdmin && (
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-icon btn-sm"
                                  onClick={() => void removeMember(m)}
                                  aria-label={`Hapus ${m.name}`}
                                >
                                  <Trash2 size={15} />
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="mt-2.5 flex flex-wrap items-center gap-2 pl-11">
                            {memberIsAdmin ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-0.5 text-xs font-medium text-accent">
                                <ShieldCheck size={12} />
                                Admin Kamar
                              </span>
                            ) : (
                              canEditRoom && (
                                <button
                                  type="button"
                                  className="btn btn-ghost btn-sm"
                                  disabled={transferringAdmin}
                                  onClick={() => void handleTransferAdmin(m)}
                                >
                                  <ShieldCheck size={13} />
                                  Jadikan Admin
                                </button>
                              )
                            )}

                            <input
                              ref={(el) => {
                                fileRefs.current[m.id] = el;
                              }}
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                e.target.value = "";
                                if (f) void onQris(m, f);
                              }}
                            />
                            {m.qris ? (
                              <>
                                <span
                                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                                    m.qris.verified ? "bg-ok-soft text-ok" : "bg-warn-soft text-warn"
                                  }`}
                                >
                                  {m.qris.verified ? <BadgeCheck size={13} /> : <CircleAlert size={13} />}
                                  {m.qris.verified ? "QRIS Terverifikasi" : "QRIS Tersimpan"}
                                </span>
                                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setViewing(m)}>
                                  <Eye size={13} />
                                  Lihat
                                </button>
                                {canEditRoom && (
                                  <>
                                    <button
                                      type="button"
                                      className="btn btn-ghost btn-sm"
                                      disabled={busy === m.id}
                                      onClick={() => fileRefs.current[m.id]?.click()}
                                    >
                                      {busy === m.id ? (
                                        <Loader2 size={13} className="animate-spin" />
                                      ) : (
                                        <RefreshCw size={13} />
                                      )}
                                      Ganti
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-ghost btn-sm"
                                      onClick={() => patchMemberSafe(m.id, { qris: null })}
                                    >
                                      <Trash2 size={13} />
                                      Hapus
                                    </button>
                                  </>
                                )}
                              </>
                            ) : (
                              canEditRoom && (
                                <button
                                  type="button"
                                  className="btn btn-secondary btn-sm"
                                  disabled={busy === m.id}
                                  onClick={() => fileRefs.current[m.id]?.click()}
                                >
                                  {busy === m.id ? <Loader2 size={13} className="animate-spin" /> : <ImageUp size={13} />}
                                  Tambah QRIS (Opsional)
                                </button>
                              )
                            )}
                            {qrisError[m.id] && <p className="w-full text-xs text-bad">{qrisError[m.id]}</p>}
                          </div>

                          {/* Optional Per-User Color Swatch Picker (ONLY inside Pengaturan Kamar -> Penghuni) */}
                          <div className="mt-2.5 flex flex-wrap items-center gap-2 pl-11">
                            <span className="text-[11.5px] text-subtle">Warna nama:</span>
                            <div
                              className="flex flex-wrap items-center gap-1.5"
                              role="radiogroup"
                              aria-label={`Pilih warna nama untuk ${m.name}`}
                            >
                              <button
                                type="button"
                                role="radio"
                                aria-checked={!m.color}
                                disabled={!canEditRoom}
                                title="Default (tanpa warna khusus)"
                                onClick={() => patchMemberSafe(m.id, { color: undefined })}
                                className={`inline-flex h-5 items-center rounded-full border px-2 text-[10.5px] font-medium transition-colors ${
                                  !m.color
                                    ? "border-[var(--line-strong)] bg-surface2 text-fg"
                                    : "border-line bg-surface text-subtle hover:text-fg"
                                } ${!canEditRoom ? "cursor-not-allowed opacity-60" : ""}`}
                              >
                                Default
                              </button>
                              {MEMBER_COLOR_OPTIONS.map((opt) => {
                                const active = m.color === opt.id;
                                return (
                                  <button
                                    key={opt.id}
                                    type="button"
                                    role="radio"
                                    aria-checked={active}
                                    aria-label={`Warna ${opt.label} untuk ${m.name}`}
                                    title={opt.label}
                                    disabled={!canEditRoom}
                                    onClick={() => patchMemberSafe(m.id, { color: active ? undefined : opt.id })}
                                    className={`h-4 w-4 rounded-full transition-transform ${opt.swatchCls} ${
                                      active
                                        ? "scale-110 ring-2 ring-[var(--fg)] ring-offset-2 ring-offset-[var(--surface)]"
                                        : "opacity-80 hover:scale-110 hover:opacity-100"
                                    } ${!canEditRoom ? "cursor-not-allowed opacity-50" : ""}`}
                                  />
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {canEditRoom && !isReadOnlyDemo ? (
                  <div data-tutorial="penghuni-invites">
                    <RoomInvitesPanel
                      roomCode={state.roomCode}
                      roomName={room.name}
                      members={members}
                      disabledInDemo={isDemo}
                    />
                  </div>
                ) : (
                  <div
                    data-tutorial="penghuni-invites"
                    className="mt-4 rounded-xl border border-line bg-surface2 px-3.5 py-3 text-xs text-muted"
                  >
                    {tr(
                      lang,
                      "Undangan privat dikelola oleh Admin Kamar.",
                      "Private room invitations are managed by the Room Admin.",
                    )}
                  </div>
                )}
              </section>
            )}

            {/* 3. TUGAS & GILIRAN (Mode AI Default + Manual) */}
            {tab === "tugas" && (
              <section className="animate-rise" aria-label={tr(lang, "Pengaturan Tugas dan Giliran", "Tasks and Turns Settings")}>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
                  <div>
                    <h2 className="title-soft text-lg font-semibold">{tr(lang, "Tugas & Giliran", "Tasks & Turns")}</h2>
                    <p className="mt-0.5 text-sm text-muted">
                      {tr(lang, "Atur setiap tugas sebagai ", "Configure each task as a ")}
                      <strong>{tr(lang, "Piket Bergilir", "Rotating Shift")}</strong>,{" "}
                      <strong>{tr(lang, "Tugas Rutin", "Recurring Task")}</strong>
                      {tr(lang, ", atau ", ", or ")}
                      <strong>{tr(lang, "Giliran Beli", "Purchase Turn")}</strong>.
                    </p>
                  </div>

                  {canEditRoom && (
                    <div
                      data-tutorial="setup-mode-switch"
                      className="inline-flex rounded-xl border border-line bg-surface2 p-1"
                      role="tablist"
                      aria-label={tr(lang, "Mode pengaturan tugas", "Task setup mode")}
                    >
                      <button
                        type="button"
                        role="tab"
                        aria-selected={setupMode === "ai"}
                        onClick={() => setSetupMode("ai")}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                          setupMode === "ai"
                            ? "bg-surface text-fg shadow-xs"
                            : "text-muted hover:text-fg"
                        }`}
                      >
                        <BrandMark size={14} />
                        {tr(lang, "Mode AI", "AI Mode")}
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={setupMode === "manual"}
                        onClick={() => setSetupMode("manual")}
                        className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                          setupMode === "manual"
                            ? "bg-surface text-fg shadow-xs"
                            : "text-muted hover:text-fg"
                        }`}
                      >
                        <SlidersHorizontal size={13} />
                        Manual
                      </button>
                    </div>
                  )}
                </div>

                {canEditRoom && setupMode === "ai" ? (
                  <div className="mt-5 flex flex-col gap-4">
                    <div data-tutorial="setup-ai-box" className="rounded-xl border border-line bg-surface2/60 p-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="flex items-center gap-1.5 text-sm font-medium text-fg">
                            <BrandMark size={16} />
                            {tr(lang, "Jelaskan rencana tugas & aturan kamarmu", "Describe your room tasks & rules")}
                          </p>
                          <p className="mt-1 text-xs leading-relaxed text-muted">
                            {tr(
                              lang,
                              `Tulis saja dalam bahasa sehari-hari. AI akan menyusun jadwal, membagi giliran awal secara adil ke semua penghuni (${members.filter((m) => !m.away).length} aktif), serta mengatur budget atau aturan bukti jika disebutkan.`,
                              `Write in everyday language. The AI will build your schedule, split starting turns fairly across all active roommates (${members.filter((m) => !m.away).length} active), and configure budget or proof rules if mentioned.`,
                            )}
                          </p>
                        </div>
                        {(aiMessages.length > 0 || aiPreview) && (
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm shrink-0 text-xs"
                            onClick={resetAiSetup}
                            disabled={aiBusy}
                          >
                            <RefreshCw size={12} />
                            {tr(lang, "Mulai ulang", "Start over")}
                          </button>
                        )}
                      </div>

                      {aiMessages.length === 0 && (
                        <div className="mt-3">
                          <p className="mb-1.5 text-[11px] font-medium text-subtle">
                            {tr(lang, "Contoh cepat:", "Quick examples:")}
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {AI_SETUP_EXAMPLES.map((ex) => (
                              <button
                                key={ex}
                                type="button"
                                disabled={aiBusy}
                                onClick={() => setAiPrompt(ex)}
                                className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-left text-xs text-prose transition-colors hover:border-line-strong hover:bg-surface2"
                              >
                                {ex}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}

                      {aiMessages.length > 0 && (
                        <div className="mt-3.5 flex flex-col gap-2 border-t border-line pt-3.5">
                          {aiMessages.map((msg, idx) => (
                            <div
                              key={idx}
                              className={`rounded-xl px-3 py-2 text-[13px] leading-relaxed ${
                                msg.role === "user"
                                  ? "ml-6 bg-surface text-fg ring-1 ring-inset ring-[var(--line)]"
                                  : "mr-6 bg-accent-soft/60 text-prose ring-1 ring-inset ring-[color-mix(in_srgb,var(--accent)_22%,transparent)]"
                              }`}
                            >
                              <span className="mb-0.5 block text-[10.5px] font-medium text-subtle">
                                {msg.role === "user" ? tr(lang, "Rencana Admin", "Admin Plan") : "Sekamar AI"}
                              </span>
                              {msg.content}
                            </div>
                          ))}
                        </div>
                      )}

                      <form
                        className="mt-3.5 flex flex-col gap-2.5"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleGenerateSetup();
                        }}
                      >
                        <textarea
                          data-tutorial="setup-ai-input"
                          rows={3}
                          value={aiPrompt}
                          disabled={aiBusy}
                          onChange={(e) => setAiPrompt(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && !e.shiftKey) {
                              e.preventDefault();
                              void handleGenerateSetup();
                            }
                          }}
                          placeholder={
                            isAwaitingClarification
                              ? tr(
                                  lang,
                                  "Tulis jawaban singkat untuk pertanyaan AI di atas...",
                                  "Type a brief answer to the AI's question above...",
                                )
                              : aiPreview
                                ? tr(
                                    lang,
                                    "Ingin ubah nominal atau jadwal? Contoh: \"galonnya 25rb, token 150rb\" atau \"piket sampah 3 hari\"...",
                                    "Want to adjust amounts or cadence? e.g. \"water 25k, electricity 150k\" or \"trash shift 3 days\"...",
                                  )
                                : tr(
                                    lang,
                                    "Contoh: Buang sampah piket 7 hari, sapu & pel tiap 3 hari, beli galon 20rb, budget bulanan 400rb, wajib bukti struk...",
                                    "e.g., Trash rotating shift 7 days, sweep & mop every 3 days, buy water 20k, monthly budget 400k, require receipt proof...",
                                  )
                          }
                          className="input resize-none py-2.5 text-sm leading-relaxed"
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[11.5px] text-subtle">
                            {tr(lang, "Enter untuk kirim · Shift+Enter untuk baris baru", "Enter to send · Shift+Enter for new line")}
                          </span>
                          <button
                            type="submit"
                            className="btn btn-primary btn-sm"
                            disabled={aiBusy || !aiPrompt.trim()}
                          >
                            {aiBusy ? <Loader2 size={14} className="animate-spin" /> : <Send size={13} />}
                            {aiBusy
                              ? tr(lang, "Menyusun jadwal…", "Building schedule…")
                              : isAwaitingClarification
                                ? tr(lang, "Kirim Jawaban", "Send Answer")
                                : aiPreview
                                  ? tr(lang, "Perbarui Jadwal", "Update Schedule")
                                  : tr(lang, "Buat Jadwal dengan AI", "Generate Schedule with AI")}
                          </button>
                        </div>
                      </form>

                      {aiError && (
                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">
                          <span className="flex items-center gap-1.5">
                            <AlertTriangle size={13} className="shrink-0" />
                            {aiError}
                          </span>
                          {(aiPrompt.trim() || aiLastFailedPrompt) && (
                            <button
                              type="button"
                              disabled={aiBusy}
                              onClick={() =>
                                void handleGenerateSetup(aiPrompt.trim() || aiLastFailedPrompt || undefined)
                              }
                              className="inline-flex shrink-0 items-center gap-1 rounded-md bg-surface px-2.5 py-1 text-[11.5px] font-medium text-fg ring-1 ring-inset ring-[var(--line)] transition-colors hover:bg-surface2"
                            >
                              <RefreshCw size={11} />
                              {tr(lang, "Coba Lagi", "Retry")}
                            </button>
                          )}
                        </div>
                      )}
                    </div>

                    {aiPreview?.status === "ready" && aiPreview.tasks && aiPreview.tasks.length > 0 && (
                      <div data-tutorial="setup-preview" className="rounded-xl border border-line bg-surface p-4">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line pb-3">
                          <div>
                            <h3 className="text-sm font-semibold text-fg">
                              {tr(
                                lang,
                                `Pratinjau Jadwal & Pembagian Giliran (${aiPreview.tasks.length} tugas)`,
                                `Schedule & Turn Preview (${aiPreview.tasks.length} ${aiPreview.tasks.length === 1 ? "task" : "tasks"})`,
                              )}
                            </h3>
                            {aiPreview.summary && (
                              <p className="mt-0.5 text-xs text-muted">{aiPreview.summary}</p>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {typeof aiPreview.monthlyBudget === "number" && (
                              <span className="rp rounded-full bg-surface2 px-2.5 py-0.5 text-[11px] font-medium text-prose ring-1 ring-inset ring-[var(--line)]">
                                {aiPreview.monthlyBudget > 0
                                  ? `Budget: ${formatRp(aiPreview.monthlyBudget)}`
                                  : tr(lang, "Tanpa batas budget", "No budget cap")}
                              </span>
                            )}
                            {typeof aiPreview.requireProof === "boolean" && (
                              <span className="rounded-full bg-surface2 px-2.5 py-0.5 text-[11px] font-medium text-prose ring-1 ring-inset ring-[var(--line)]">
                                {tr(lang, "Bukti transaksi:", "Transaction proof:")}{" "}
                                {aiPreview.requireProof ? tr(lang, "Wajib", "Required") : tr(lang, "Opsional", "Optional")}
                              </span>
                            )}
                          </div>
                        </div>

                        <ul className="divide-y divide-[var(--line)]">
                          {aiPreview.tasks.map((t, idx) => {
                            const starter = members.find((m) => m.id === t.currentAssigneeId)?.name ?? "—";
                            const orderNames = t.rotationOrder
                              .map((id) => members.find((m) => m.id === id)?.name)
                              .filter(Boolean)
                              .join(" → ");
                            const cadence =
                              t.mode === "shift"
                                ? tr(lang, `Piket Bergilir · ${t.durationDays} hari`, `Rotating Shift · ${t.durationDays}d`)
                                : t.mode === "interval"
                                  ? tr(lang, `Tugas Rutin · Tiap ${t.intervalDays} hari`, `Recurring Task · Every ${t.intervalDays}d`)
                                  : tr(lang, "Giliran Beli", "Purchase Turn");
                            return (
                              <li key={`${t.name}-${idx}`} className="flex flex-wrap items-center justify-between gap-2 py-3">
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-sm font-medium text-fg">{t.name}</span>
                                    <span
                                      className={`rp rounded-full px-2 py-0.5 text-[11px] font-medium ${
                                        t.cost > 0
                                          ? "bg-accent-soft text-accent"
                                          : "bg-surface2 text-subtle"
                                      }`}
                                    >
                                      {t.cost > 0 ? formatRp(t.cost) : tr(lang, "Gratis", "Free")}
                                    </span>
                                  </div>
                                  <p className="mt-0.5 text-xs text-muted">
                                    {cadence}
                                    {orderNames ? ` · ${tr(lang, "Urutan:", "Order:")} ${orderNames}` : ""}
                                  </p>
                                </div>
                                <span className="shrink-0 rounded-full bg-ok-soft px-2.5 py-1 text-xs font-medium text-ok">
                                  {tr(lang, "Mulai:", "Starts:")} {starter}
                                </span>
                              </li>
                            );
                          })}
                        </ul>

                        {aiApplied && (
                          <p className="mt-3 flex items-center gap-1.5 rounded-lg bg-ok-soft px-3 py-2 text-xs font-medium text-ok">
                            <CheckCircle2 size={14} className="shrink-0" />
                            {tr(
                              lang,
                              "Pengaturan tugas berhasil diterapkan dan disinkronkan ke kamar.",
                              "Task setup applied and synced to the room.",
                            )}
                          </p>
                        )}

                        <div className="mt-4 flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3">
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => applyGeneratedSetup(true)}
                          >
                            <SlidersHorizontal size={13} />
                            {tr(lang, "Ubah di Manual", "Edit in Manual")}
                          </button>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => applyGeneratedSetup(false)}
                          >
                            <Check size={14} />
                            {tr(lang, "Terapkan ke Kamar", "Apply to Room")}
                          </button>
                        </div>
                      </div>
                    )}

                    {chores.length > 0 && !aiPreview && (
                      <div className="flex items-center justify-between rounded-xl border border-line bg-surface px-3.5 py-2.5 text-xs text-muted">
                        <span>
                          {tr(lang, "Saat ini kamar memiliki ", "This room currently has ")}
                          <strong className="text-fg">
                            {chores.length} {tr(lang, "tugas", chores.length === 1 ? "task" : "tasks")}
                          </strong>
                          {tr(lang, " aktif.", " active.")}
                        </span>
                        <button
                          type="button"
                          className="font-medium text-accent hover:underline"
                          onClick={() => setSetupMode("manual")}
                        >
                          {tr(lang, "Lihat & edit manual", "View & edit manually")}
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    {aiApplied && (
                      <p className="mt-4 flex items-center gap-1.5 rounded-xl bg-ok-soft px-3.5 py-2.5 text-xs font-medium text-ok">
                        <CheckCircle2 size={14} className="shrink-0" />
                        Jadwal dari AI sudah diterapkan — kamu bisa menyesuaikan detail setiap tugas di bawah.
                      </p>
                    )}

                    {chores.length === 0 ? (
                      <p className="my-5 rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-subtle">
                        Belum ada tugas. Tambah sendiri atau pilih saran di bawah.
                      </p>
                    ) : (
                  <div className="divide-y divide-[var(--line)]">
                    {chores.map((c) => {
                      const cost = c.cost ?? 0;
                      const safeDuration = clampDays(c.durationDays, 7);
                      const safeInterval = clampDays(c.intervalDays, 1);
                      const order = getValidOrder(c, members);
                      const effId = getEffectiveAssignee(c, members, nowDate);
                      const previewLine = buildSchedulePreview(c, members, nowDate, lang);
                      return (
                        <div key={c.id} className="flex flex-col gap-3.5 py-5">
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              className={`input min-w-0 flex-[1_1_11rem] py-1.5 font-medium ${
                                !canEditRoom ? "cursor-not-allowed opacity-70" : ""
                              }`}
                              value={c.name}
                              disabled={!canEditRoom}
                              aria-label={tr(lang, "Nama tugas", "Task name")}
                              placeholder={tr(lang, "Nama tugas", "Task name")}
                              onChange={(e) => patchChoreSafe(c.id, { name: e.target.value })}
                            />
                            <select
                              className={`input w-[10.5rem] py-1.5 ${!canEditRoom ? "cursor-not-allowed opacity-70" : ""}`}
                              value={c.mode}
                              disabled={!canEditRoom}
                              aria-label={tr(lang, "Mode giliran", "Turn mode")}
                              onChange={(e) => switchChoreMode(c, e.target.value as ChoreMode)}
                            >
                              <option value="shift">{tr(lang, "Piket Bergilir", "Rotating Shift")}</option>
                              <option value="interval">{tr(lang, "Tugas Rutin", "Recurring Task")}</option>
                              <option value="event">{tr(lang, "Giliran Beli", "Purchase Turn")}</option>
                            </select>
                            {canEditRoom && (
                              <button
                                type="button"
                                className="btn btn-ghost btn-icon btn-sm"
                                aria-label={`Hapus tugas ${c.name}`}
                                onClick={() => {
                                  if (!canEditRoom) return;
                                  updateState((s) => ({ ...s, chores: s.chores.filter((x) => x.id !== c.id) }));
                                }}
                              >
                                <Trash2 size={16} />
                              </button>
                            )}
                          </div>

                          {c.mode === "shift" ? (
                            <div className="flex flex-col gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <div className="flex items-center gap-2 text-xs font-medium text-muted">
                                  <span>Selama</span>
                                  <input
                                    type="number"
                                    min={1}
                                    max={365}
                                    inputMode="numeric"
                                    disabled={!canEditRoom}
                                    aria-label={`Durasi hari piket untuk ${c.name}`}
                                    className={`input rp w-[4.5rem] py-1 text-center ${
                                      !canEditRoom ? "cursor-not-allowed opacity-70" : ""
                                    }`}
                                    value={safeDuration}
                                    onChange={(e) => {
                                      const parsed = parseInt(e.target.value, 10);
                                      if (Number.isFinite(parsed) && parsed >= 1) {
                                        updateShiftDuration(c, parsed);
                                      }
                                    }}
                                  />
                                  <span>hari</span>
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  {SHIFT_PRESETS.map((preset) => (
                                    <button
                                      key={preset}
                                      type="button"
                                      disabled={!canEditRoom}
                                      aria-pressed={safeDuration === preset}
                                      onClick={() => updateShiftDuration(c, preset)}
                                      className={`btn btn-sm px-2.5 py-1 text-xs ${
                                        safeDuration === preset ? "btn-primary" : "btn-secondary"
                                      }`}
                                    >
                                      {preset} hari
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <p className="text-xs leading-relaxed text-subtle">{previewLine}</p>
                            </div>
                          ) : c.mode === "interval" ? (
                            <div className="flex flex-col gap-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <div className="flex items-center gap-2 text-xs font-medium text-muted">
                                  <span>Setiap</span>
                                  <input
                                    type="number"
                                    min={1}
                                    max={365}
                                    inputMode="numeric"
                                    disabled={!canEditRoom}
                                    aria-label={`Interval hari rutin untuk ${c.name}`}
                                    className={`input rp w-[4.5rem] py-1 text-center ${
                                      !canEditRoom ? "cursor-not-allowed opacity-70" : ""
                                    }`}
                                    value={safeInterval}
                                    onChange={(e) => {
                                      const parsed = parseInt(e.target.value, 10);
                                      if (Number.isFinite(parsed) && parsed >= 1) {
                                        patchChoreSafe(c.id, { intervalDays: clampDays(parsed, 1) });
                                      }
                                    }}
                                  />
                                  <span>hari</span>
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  {INTERVAL_PRESETS.map((preset) => (
                                    <button
                                      key={preset}
                                      type="button"
                                      disabled={!canEditRoom}
                                      aria-pressed={safeInterval === preset}
                                      onClick={() => patchChoreSafe(c.id, { intervalDays: preset })}
                                      className={`btn btn-sm px-2.5 py-1 text-xs ${
                                        safeInterval === preset ? "btn-primary" : "btn-secondary"
                                      }`}
                                    >
                                      {preset} hari
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <p className="text-xs leading-relaxed text-subtle">{previewLine}</p>
                            </div>
                          ) : (
                            <p className="text-xs leading-relaxed text-subtle">{previewLine}</p>
                          )}

                          {/* Reorderable Urutan Giliran */}
                          {order.length > 0 && (
                            <div className="rounded-xl border border-line bg-surface2 p-3">
                              <div className="mb-2 flex items-center justify-between gap-2">
                                <span className="text-xs font-medium text-muted">Urutan Giliran</span>
                                <span className="text-[11px] text-subtle">
                                  {c.mode === "shift"
                                    ? "Geser urutan agar #1 mulai hari ini"
                                    : "Berputar mengikuti urutan di bawah"}
                                </span>
                              </div>
                              <ul className="flex flex-col gap-1.5">
                                {order.map((memberId, idx) => {
                                  const m = members.find((x) => x.id === memberId);
                                  if (!m) return null;
                                  const isCurrent = memberId === effId;
                                  return (
                                    <li
                                      key={memberId}
                                      className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[13px]"
                                    >
                                      <div className="flex min-w-0 items-center gap-2">
                                        <span className="rp w-5 text-xs text-subtle">#{idx + 1}</span>
                                        <span
                                          className={`truncate font-medium ${memberNameColorClass(members, memberId, "text-fg")}`}
                                        >
                                          {m.name}
                                        </span>
                                        {m.away && (
                                          <span className="rounded-full bg-surface2 px-2 py-0.5 text-[10.5px] text-subtle">
                                            Sedang Pergi
                                          </span>
                                        )}
                                        {isCurrent && (
                                          <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[10.5px] font-medium text-accent">
                                            {c.mode === "shift" ? "Periode ini" : "Giliran aktif"}
                                          </span>
                                        )}
                                      </div>
                                      {canEditRoom && (
                                        <div className="flex shrink-0 items-center gap-1">
                                          <button
                                            type="button"
                                            className="btn btn-ghost btn-icon h-7 w-7"
                                            disabled={idx === 0}
                                            onClick={() => moveInRotation(c, idx, -1)}
                                            aria-label={`Naikkan ${m.name} pada urutan ${c.name}`}
                                          >
                                            <ChevronUp size={14} />
                                          </button>
                                          <button
                                            type="button"
                                            className="btn btn-ghost btn-icon h-7 w-7"
                                            disabled={idx === order.length - 1}
                                            onClick={() => moveInRotation(c, idx, 1)}
                                            aria-label={`Turunkan ${m.name} pada urutan ${c.name}`}
                                          >
                                            <ChevronDown size={14} />
                                          </button>
                                        </div>
                                      )}
                                    </li>
                                  );
                                })}
                              </ul>
                            </div>
                          )}

                          {/* Optional Cost & Category */}
                          <div className="flex flex-col gap-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-xs font-medium text-muted">
                                {tr(lang, "Perkiraan Biaya (Opsional)", "Estimated Cost (Optional)")}
                              </span>
                              <span
                                className={`rp rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                                  cost > 0
                                    ? "bg-accent-soft text-accent"
                                    : "bg-surface2 text-subtle ring-1 ring-inset ring-[var(--line)]"
                                }`}
                              >
                                {choreCostLabel(c, lang)}
                              </span>
                            </div>
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                              <div className={`input-group py-1.5 ${!canEditRoom ? "opacity-70" : ""}`}>
                                <span className="rp shrink-0 select-none text-sm font-medium text-subtle">Rp</span>
                                <input
                                  inputMode="numeric"
                                  disabled={!canEditRoom}
                                  aria-label={tr(lang, `Biaya tugas untuk ${c.name}`, `Task cost for ${c.name}`)}
                                  className="input-bare rp"
                                  value={cost ? formatRp(cost).replace("Rp ", "") : ""}
                                  placeholder={tr(lang, "0 (gratis)", "0 (free)")}
                                  onChange={(e) => patchChoreSafe(c.id, { cost: parseRupiahInput(e.target.value) })}
                                />
                              </div>
                              <select
                                className={`input py-1.5 ${!canEditRoom ? "cursor-not-allowed opacity-70" : ""}`}
                                disabled={!canEditRoom}
                                aria-label={tr(lang, `Kategori biaya untuk ${c.name}`, `Cost category for ${c.name}`)}
                                value={c.category ?? "Lainnya"}
                                onChange={(e) => patchChoreSafe(c.id, { category: e.target.value as Category })}
                              >
                                {CATEGORIES.map((cat) => (
                                  <option key={cat} value={cat}>
                                    {tr(lang, "Kategori:", "Category:")} {categoryLabel(cat, lang)}
                                  </option>
                                ))}
                              </select>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {canEditRoom && (
                  <div className="mt-4 border-t border-line pt-4">
                    <button type="button" className="btn btn-secondary w-full" onClick={() => addChore()}>
                      <Plus size={16} />
                      Tambah Tugas
                    </button>

                    {suggestions.length > 0 && (
                      <div className="mt-4">
                        <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted">
                          <BrandMark size={14} />
                          {tr(lang, `Saran untuk ${room.type}`, `Suggestions for ${room.type}`)}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {suggestions.map((sug) => (
                            <button
                              key={sug.name}
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() =>
                                addChore(sug.name, sug.mode, sug.durationDays, sug.intervalDays, sug.cost, sug.category)
                              }
                            >
                              <Plus size={13} />
                              {sug.name}
                              {sug.cost > 0 && (
                                <span className="rp text-[11px] text-subtle">({formatRp(sug.cost)})</span>
                              )}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
                  </>
                )}
              </section>
            )}

            {/* 4. KONSUMSI (Always-On Status + Projection + Optional Cap + Category & Resource Summary) */}
            {tab === "budget" && (
              <section className="animate-rise" aria-label={tr(lang, "Pengaturan Konsumsi Bulanan", "Monthly Consumption Settings")}>
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line pb-4">
                  <div>
                    <h2 className="title-soft text-lg font-semibold">{tr(lang, "Konsumsi", "Consumption")}</h2>
                    <p className="mt-0.5 text-sm text-muted">
                      {tr(
                        lang,
                        "Pantau konsumsi kamar, proyeksi pengeluaran, dan atur batas opsional bulan ini.",
                        "Track room consumption, spending projection, and set an optional monthly cap.",
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAnalyticsOpen(true)}
                    className="btn btn-secondary btn-sm shrink-0 rounded-full px-3 text-xs"
                  >
                    <PieChart size={13} className="text-accent" />
                    {tr(lang, "Buka Analitik Konsumsi", "Open Consumption Analytics")}
                  </button>
                </div>

                {(() => {
                  const consSnap = computeConsumptionAnalytics(state, now, "this_month", lang);
                  const projSpend = consSnap.projection.projectedSpend;
                  const projPct =
                    projSpend !== null && room.budget > 0 ? Math.round((projSpend / room.budget) * 100) : null;
                  const projTone =
                    projPct === null
                      ? "text-muted"
                      : projPct > 100
                        ? "text-bad"
                        : projPct >= 80
                          ? "text-warn"
                          : "text-ok";
                  return (
                    <>
                      {/* Always-On Status + Projection Card */}
                      <div data-tutorial="setup-konsumsi-status" className="mt-5 rounded-2xl border border-line bg-surface2 p-4">
                        {room.budget > 0 ? (
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs text-subtle">
                                {tr(lang, "Status konsumsi bulan ini", "This month's consumption status")}
                              </p>
                              <span
                                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${budgetMeta.cls}`}
                              >
                                <budgetMeta.Icon size={13} />
                                {budgetMeta.label}
                              </span>
                            </div>
                            <div className="mt-1.5 flex items-baseline justify-between gap-2">
                              <p
                                className={`rp tabular-nums text-xl font-semibold ${
                                  isOverBudget ? "text-bad" : bSnap.status === "hampir" ? "text-warn" : "text-fg"
                                }`}
                              >
                                {isOverBudget
                                  ? tr(
                                      lang,
                                      `Lewat ${formatRp(bSnap.total - room.budget)}`,
                                      `Over by ${formatRp(bSnap.total - room.budget)}`,
                                    )
                                  : tr(
                                      lang,
                                      `Sisa ${formatRp(room.budget - bSnap.total)}`,
                                      `${formatRp(room.budget - bSnap.total)} left`,
                                    )}
                              </p>
                              <span className="rp tabular-nums text-sm font-medium text-muted">
                                {bSnap.pct}% {tr(lang, "terpakai", "used")}
                              </span>
                            </div>
                            <p className="rp tabular-nums mt-1 text-xs text-subtle">
                              {tr(
                                lang,
                                `Terpakai ${formatRp(bSnap.total)} dari ${formatRp(room.budget)}`,
                                `Spent ${formatRp(bSnap.total)} of ${formatRp(room.budget)}`,
                              )}
                            </p>
                            <div
                              className="mt-2.5 h-2 overflow-hidden rounded-full bg-surface"
                              role="progressbar"
                              aria-valuenow={clampedPct}
                              aria-valuemin={0}
                              aria-valuemax={100}
                            >
                              <div
                                className={`h-full rounded-full bg-gradient-to-r ${budgetMeta.grad}`}
                                style={{ width: `${clampedPct}%` }}
                              />
                            </div>
                            <p className={`rp tabular-nums mt-2 text-xs font-medium ${projTone}`}>
                              {projSpend === null
                                ? tr(
                                    lang,
                                    "Proyeksi akhir bulan: Belum cukup data (tersedia mulai tanggal 7)",
                                    "End-of-month projection: Not enough data yet (available from day 7)",
                                  )
                                : tr(
                                    lang,
                                    `Proyeksi akhir bulan: ${formatRp(projSpend)} (${projPct}% dari batas)`,
                                    `End-of-month projection: ${formatRp(projSpend)} (${projPct}% of cap)`,
                                  )}
                            </p>
                          </div>
                        ) : (
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs text-subtle">
                                {tr(lang, "Status konsumsi bulan ini", "This month's consumption status")}
                              </p>
                              <span className="rounded-full bg-surface px-2.5 py-0.5 text-xs font-medium text-muted">
                                {tr(lang, "Tanpa batas", "No cap")}
                              </span>
                            </div>
                            <p className="rp tabular-nums mt-1 text-lg font-semibold text-fg">
                              {tr(lang, "Terpakai bulan ini:", "Spent this month:")} {formatRp(bSnap.total)}
                            </p>
                            <p className="rp tabular-nums mt-1 text-xs text-muted">
                              {projSpend === null
                                ? tr(
                                    lang,
                                    "Proyeksi akhir bulan: Belum cukup data (tersedia mulai tanggal 7)",
                                    "End-of-month projection: Not enough data yet (available from day 7)",
                                  )
                                : tr(
                                    lang,
                                    `Proyeksi akhir bulan: ${formatRp(projSpend)} (${consSnap.projection.daysElapsed}/${consSnap.projection.daysInMonth} hari)`,
                                    `End-of-month projection: ${formatRp(projSpend)} (${consSnap.projection.daysElapsed}/${consSnap.projection.daysInMonth} days)`,
                                  )}
                            </p>
                          </div>
                        )}
                      </div>

                      {/* Optional Monthly Cap Editor */}
                      <div className="divide-y divide-[var(--line)]">
                        <div data-tutorial="budget-cap" className="py-5">
                          <label htmlFor="budget-cap" className="block text-sm font-medium text-fg">
                            {tr(lang, "Batas Pengeluaran Bulanan (Opsional)", "Monthly Spending Cap (Optional)")}
                          </label>
                          <p className="mt-0.5 text-xs text-subtle">
                            {tr(
                              lang,
                              "Isi 0 atau kosongkan jika kamar tidak menetapkan batas (Tanpa batas).",
                              "Enter 0 or leave blank for no monthly cap (unlimited).",
                            )}
                          </p>
                          <div className="mt-3 flex gap-2">
                            <div className={`input-group flex-1 ${!canEditRoom ? "opacity-70" : ""}`}>
                              <span className="rp shrink-0 select-none text-sm font-medium text-subtle">Rp</span>
                              <input
                                id="budget-cap"
                                inputMode="numeric"
                                disabled={!canEditRoom}
                                className="input-bare rp"
                                value={budgetDraft ? formatRp(budgetDraft).replace("Rp ", "") : ""}
                                placeholder={tr(lang, "0 (Tanpa batas)", "0 (No cap)")}
                                onChange={(e) => setBudgetDraft(parseRupiahInput(e.target.value))}
                              />
                            </div>
                            <button
                              type="button"
                              className="btn btn-primary shrink-0"
                              disabled={!canEditRoom}
                              onClick={saveBudget}
                            >
                              {budgetSaved ? <Check size={14} /> : null}
                              {budgetSaved ? tr(lang, "Tersimpan", "Saved") : tr(lang, "Simpan", "Save")}
                            </button>
                          </div>
                        </div>

                        {/* 5-Category Breakdown */}
                        <div data-tutorial="setup-konsumsi-categories" className="py-5">
                          <p className="mb-2.5 text-sm font-medium text-fg">
                            {tr(lang, "Rincian per Kategori (Bulan Ini)", "Breakdown by Category (This Month)")}
                          </p>
                          <ul className="divide-y divide-[var(--line)] rounded-xl border border-line bg-surface px-3.5">
                            {CATEGORIES.map((cat) => (
                              <li key={cat} className="flex items-center justify-between py-2.5 text-[13.5px]">
                                <span className="flex items-center gap-2 text-muted">
                                  {CAT_ICON[cat]}
                                  {categoryLabel(cat, lang)}
                                </span>
                                <span className="rp tabular-nums font-medium text-fg">{formatRp(catTotals[cat])}</span>
                              </li>
                            ))}
                          </ul>
                        </div>

                        {/* Compact Utilities & Non-Essential Summary */}
                        <div data-tutorial="setup-konsumsi-resources" className="py-5">
                          <p className="mb-1 text-sm font-medium text-fg">
                            {tr(lang, "Utilitas & Non-Esensial", "Utilities & Non-Essential")}
                          </p>
                          <p className="mb-2 text-xs text-subtle">
                            {tr(
                              lang,
                              "Ringkasan pemakaian Amenitas, Air, dan Listrik serta porsi penggunaan non-esensial bulan ini.",
                              "Summary of Amenities, Water, and Electricity usage plus non-essential spending share this month.",
                            )}
                          </p>
                          <div className="rounded-xl border border-line bg-surface p-3.5 text-xs">
                            <div className="flex flex-wrap gap-1.5">
                              {consSnap.utilityAmenityUsage.map((u) => (
                                <span
                                  key={u.category}
                                  className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface2 px-2.5 py-1 text-[11.5px] text-fg"
                                >
                                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: u.hex }} />
                                  <span>{u.label}:</span>
                                  <strong className="rp tabular-nums">
                                    {u.count}× ({formatRp(u.totalSpend)})
                                  </strong>
                                </span>
                              ))}
                            </div>
                            <p className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2 font-medium text-fg">
                              <span className="flex items-center gap-1.5">
                                <Leaf
                                  size={13}
                                  className={`shrink-0 ${consSnap.nonEssential.status === "boros" ? "text-bad" : "text-ok"}`}
                                />
                                <span className="rp tabular-nums">
                                  {tr(
                                    lang,
                                    `Penggunaan Non-Esensial: ${formatRp(consSnap.nonEssential.nonEssentialSpend)} (${consSnap.nonEssential.shareOfSpendPct}%)`,
                                    `Non-Essential Spend: ${formatRp(consSnap.nonEssential.nonEssentialSpend)} (${consSnap.nonEssential.shareOfSpendPct}%)`,
                                  )}
                                </span>
                              </span>
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                                  consSnap.nonEssential.status === "boros"
                                    ? "bg-bad-soft text-bad"
                                    : "bg-ok-soft text-ok"
                                }`}
                              >
                                {consSnap.nonEssential.status === "boros" ? "Boros" : "Hemat"}
                              </span>
                            </p>
                          </div>
                        </div>
                      </div>
                    </>
                  );
                })()}
              </section>
            )}

            {/* 5. AKSESIBILITAS */}
            {tab === "aksesibilitas" && (
              <section className="animate-rise" aria-label="Pengaturan Aksesibilitas">
                <div className="border-b border-line pb-4">
                  <h2 className="title-soft text-lg font-semibold">Aksesibilitas</h2>
                  <p className="mt-0.5 text-sm text-muted">
                    Tersinkron langsung dengan menu Aksesibilitas di bilah samping dan tersimpan di perangkat ini.
                  </p>
                </div>

                <div className="divide-y divide-[var(--line)]">
                  <div className="flex flex-col gap-3 py-5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-fg">Ukuran Teks</p>
                      <p className="mt-0.5 text-xs text-subtle">Perbesar teks di seluruh aplikasi secara proporsional.</p>
                    </div>
                    <div
                      className="grid grid-cols-3 gap-1 rounded-xl border border-line bg-surface2 p-1 sm:w-64"
                      role="radiogroup"
                      aria-label="Ukuran Teks"
                    >
                      {SCALES.map((s) => {
                        const active = a11y.textScale === s.value;
                        return (
                          <button
                            key={s.value}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => updateA11y({ textScale: s.value })}
                            className={`rounded-lg px-2 py-1.5 text-center text-xs font-medium transition-colors ${
                              active ? "bg-cta text-cta-fg" : "text-muted hover:text-fg"
                            }`}
                          >
                            <span className="block">{s.label}</span>
                            <span className="block text-[10px] font-normal opacity-80">{s.pct}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-4 py-5">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-fg">Kontras Tinggi (WCAG AAA)</p>
                      <p className="mt-0.5 text-xs text-subtle">
                        Garis batas tegas, tanpa kaca transparan, teks minimal kontras 7:1, dan garis fokus tebal.
                      </p>
                    </div>
                    <Toggle
                      checked={a11y.highContrast}
                      label="Kontras Tinggi"
                      onChange={(v) => updateA11y({ highContrast: v })}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-4 py-5">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-fg">Kurangi Animasi</p>
                      <p className="mt-0.5 text-xs text-subtle">
                        Nonaktifkan transisi dan animasi geser di seluruh antarmuka.
                      </p>
                    </div>
                    <Toggle
                      checked={a11y.reduceMotion}
                      label="Kurangi Animasi"
                      onChange={(v) => updateA11y({ reduceMotion: v })}
                    />
                  </div>

                  <div className="flex flex-col gap-3 py-5">
                    <div className="flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 text-sm font-medium text-fg">
                          <Volume2 size={15} className="text-accent" />
                          Bacakan Balasan Otomatis
                        </p>
                        <p className="mt-0.5 text-xs text-subtle">
                          {ttsSupported
                            ? "Setiap balasan baru dari Asisten Sekamar dibacakan otomatis dalam bahasa Indonesia."
                            : "Pembaca suara tidak didukung di browser ini."}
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
                      <div>
                        <button type="button" className="btn btn-secondary btn-sm" onClick={stopSpeaking}>
                          <VolumeX size={14} />
                          Hentikan Suara
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </section>
            )}

            {isOnboarding && (
              <div className="mt-8 border-t border-line pt-5">
                <button type="button" className="btn btn-primary w-full py-3 text-[15px]" onClick={saveAndReturn}>
                  Simpan &amp; Mulai
                </button>
              </div>
            )}
          </div>
        </main>
      </div>

      {viewing?.qris && (
        <Modal title={`QRIS ${viewing.name}`} onClose={() => setViewing(null)}>
          <div className="flex flex-col items-center gap-3 text-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={viewing.qris.image}
              alt={`QRIS ${viewing.name}`}
              className="w-full max-w-[16rem] rounded-2xl border border-line bg-white"
            />
            <p className="text-sm font-medium text-fg">{viewing.qris.accountName}</p>
          </div>
        </Modal>
      )}

      {deleteModalOpen && isAdmin && !isReadOnlyDemo && !isDemo && (
        <Modal
          title={tr(lang, "Hapus Kamar Secara Permanen", "Permanently Delete Room")}
          onClose={() => {
            if (!deletingRoom) setDeleteModalOpen(false);
          }}
        >
          <form className="flex flex-col gap-4" onSubmit={(e) => void handleConfirmDeleteRoom(e)}>
            <div className="rounded-xl border border-bad/40 bg-bad-soft px-3.5 py-3 text-xs leading-relaxed text-bad">
              {tr(
                lang,
                "Tindakan ini permanen. Semua anggota kamar akan keluar, dan seluruh tugas, pengeluaran, patungan, riwayat chat, serta foto bukti tidak bisa dipulihkan.",
                "This action is permanent. All roommates will lose access and all chores, expenses, split bills, chat history, and receipt images cannot be recovered.",
              )}
            </div>

            <div>
              <label htmlFor="confirm-delete-room" className="mb-1.5 block text-xs font-medium text-muted">
                {tr(
                  lang,
                  `Ketik nama kamar "${expectedRoomName}" untuk mengonfirmasi:`,
                  `Type room name "${expectedRoomName}" to confirm:`,
                )}
              </label>
              <input
                id="confirm-delete-room"
                type="text"
                className="input"
                autoFocus
                disabled={deletingRoom}
                placeholder={expectedRoomName}
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
              />
            </div>

            {deleteError && (
              <p className="flex items-start gap-2 rounded-xl bg-bad-soft px-3 py-2 text-xs text-bad" role="alert">
                <CircleAlert size={14} className="mt-0.5 shrink-0" />
                <span>{deleteError}</span>
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                disabled={deletingRoom}
                onClick={() => setDeleteModalOpen(false)}
              >
                {tr(lang, "Batal", "Cancel")}
              </button>
              <button
                type="submit"
                disabled={deleteConfirmText.trim() !== expectedRoomName || deletingRoom}
                className="btn btn-sm rounded-xl border border-bad/40 bg-bad text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {deletingRoom ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                {tr(lang, "Hapus Permanen", "Delete Permanently")}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {analyticsOpen && (
        <BudgetAnalyticsModal
          state={state}
          now={now}
          initialTab="consumption"
          onClose={() => setAnalyticsOpen(false)}
        />
      )}
    </div>
  );
}
