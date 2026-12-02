import { DEFAULT_DEMO_MONTHLY_BUDGET, DEFAULT_MONTHLY_BUDGET } from "./budget";
import { isValidMemberColor } from "./memberColors";
import { clampDays, getLocalDateStr } from "./rotation";
import { normalizeRoomCode, supabase } from "./supabase";
import type {
  AppState,
  Category,
  ChatCard,
  ChatMessage,
  Chore,
  ChoreMode,
  Expense,
  LocalSession,
  SyncStatus,
} from "./types";

const ROOM_KEY = "sekamar_room_state_v5";
const DEMO_ROOM_KEY = "sekamar_demo_state_v2";
const LEGACY_DEMO_ROOM_KEYS = ["sekamar_demo_state_v1"];
const SESSION_KEY = "sekamar_session_v1";
const OLD_KEYS = [
  "sekamar:v1",
  "sekamar:room:v2",
  "sekamar_room_state_v3",
  "sekamar_room_state_v4",
];
const THEME_KEY = "sekamar:theme";
const SYNC_CHANNEL = "sekamar-room-sync";

/** undefined = not read yet (server / first render), null = nothing saved. */
type Snapshot = AppState | null | undefined;

let cache: Snapshot;
let sessionCache: LocalSession | null | undefined;
let syncStatusCache: SyncStatus = "offline";

const roomListeners = new Set<() => void>();
const sessionListeners = new Set<() => void>();
const syncListeners = new Set<() => void>();

let channel: BroadcastChannel | null = null;
let syncInitialized = false;

const VALID_CATEGORIES = new Set<Category>(["Air", "Listrik", "Pangan", "Kebersihan", "Amenitas", "Lainnya"]);
const VALID_MODES = new Set<ChoreMode>(["shift", "interval", "event"]);
const VALID_CARDS = new Set([
  "entry",
  "budget",
  "budget_chart",
  "reminder",
  "chores",
  "sejarah",
  "patungan",
  "manual_cta",
  "calendar_cta",
  "responsibility",
  "duplicate_confirm",
]);

function normalizeChore(raw: Chore, memberIds: string[]): Chore {
  const mode: ChoreMode = VALID_MODES.has(raw.mode) ? raw.mode : "shift";
  const cost = typeof raw.cost === "number" && Number.isFinite(raw.cost) && raw.cost > 0 ? Math.round(raw.cost) : 0;
  const category: Category = VALID_CATEGORIES.has(raw.category) ? raw.category : "Lainnya";
  const rawOrder = Array.isArray(raw.rotationOrder)
    ? raw.rotationOrder.filter((id) => memberIds.includes(id))
    : [];
  const order = Array.from(new Set([...rawOrder, ...memberIds]));
  const todayStr = getLocalDateStr(new Date());
  const currentAssigneeId =
    typeof raw.currentAssigneeId === "string" && order.includes(raw.currentAssigneeId)
      ? raw.currentAssigneeId
      : (order[0] ?? memberIds[0] ?? "");
  return {
    id: raw.id,
    name: raw.name,
    mode,
    rotationOrder: order,
    durationDays: clampDays(raw.durationDays, 7),
    periodStartDate: typeof raw.periodStartDate === "string" && raw.periodStartDate ? raw.periodStartDate : todayStr,
    periodOverride: raw.periodOverride,
    intervalDays: clampDays(raw.intervalDays, 1),
    lastDoneAt: typeof raw.lastDoneAt === "string" && raw.lastDoneAt ? raw.lastDoneAt : undefined,
    currentAssigneeId,
    cost,
    category,
    isPatungan: !!raw.isPatungan,
  };
}

function normalizeExpense(raw: Expense): Expense {
  const category: Category = VALID_CATEGORIES.has(raw.category) ? raw.category : "Lainnya";
  const img =
    typeof raw.proofImageUrl === "string" && raw.proofImageUrl
      ? raw.proofImageUrl
      : typeof raw.proofImage === "string" && raw.proofImage
        ? raw.proofImage
        : undefined;
  return {
    id: raw.id,
    title: raw.title,
    category,
    amount: typeof raw.amount === "number" && Number.isFinite(raw.amount) ? Math.max(0, Math.round(raw.amount)) : 0,
    paidBy: raw.paidBy,
    isPatungan: !!raw.isPatungan && Array.isArray(raw.shares) && raw.shares.length > 0,
    shares: raw.isPatungan && Array.isArray(raw.shares) ? raw.shares : undefined,
    choreId: raw.choreId,
    choreAction: raw.choreAction,
    previousAssigneeId: raw.previousAssigneeId,
    previousLastDoneAt: raw.previousLastDoneAt,
    createdAt: typeof raw.createdAt === "number" ? raw.createdAt : Date.now(),
    cancelled: !!raw.cancelled,
    receipt: raw.receipt,
    proofImageUrl: img,
    ocrSummary: typeof raw.ocrSummary === "string" && raw.ocrSummary ? raw.ocrSummary : undefined,
    wasteSegregated: typeof raw.wasteSegregated === "boolean" ? raw.wasteSegregated : undefined,
  };
}

interface LegacyChatMessage {
  id?: string;
  role?: "user" | "ai";
  text?: string;
  senderType?: "user" | "assistant" | "system";
  senderMemberId?: string;
  senderName?: string;
  content?: string;
  proofImageUrl?: string;
  proofImage?: string;
  ocrSummary?: string;
  card?: ChatCard;
  createdAt?: string | number;
}

function normalizeChatMessages(raw: LegacyChatMessage[] | undefined): ChatMessage[] {
  if (!Array.isArray(raw)) return [];
  const out: ChatMessage[] = [];
  for (const m of raw) {
    if (!m || m.id === "msg-opening" || m.id === "msg-welcome" || m.id === "msg-briefing") continue;
    const senderType: ChatMessage["senderType"] =
      m.senderType === "user" || m.senderType === "assistant" || m.senderType === "system"
        ? m.senderType
        : m.role === "user"
          ? "user"
          : "assistant";
    const content = typeof m.content === "string" ? m.content : typeof m.text === "string" ? m.text : "";
    const card = m.card && VALID_CARDS.has(m.card.type) ? m.card : undefined;
    const img =
      typeof m.proofImageUrl === "string" && m.proofImageUrl
        ? m.proofImageUrl
        : typeof m.proofImage === "string" && m.proofImage
          ? m.proofImage
          : undefined;
    if (!content && !card && !img) continue;
    const createdAt =
      typeof m.createdAt === "string"
        ? m.createdAt
        : typeof m.createdAt === "number"
          ? new Date(m.createdAt).toISOString()
          : new Date().toISOString();
    out.push({
      id: typeof m.id === "string" && m.id ? m.id : `msg-${out.length}-${Date.now()}`,
      senderType,
      senderMemberId: typeof m.senderMemberId === "string" ? m.senderMemberId : undefined,
      senderName: typeof m.senderName === "string" ? m.senderName : undefined,
      content,
      proofImageUrl: img,
      ocrSummary: typeof m.ocrSummary === "string" && m.ocrSummary ? m.ocrSummary : undefined,
      card,
      createdAt,
    });
  }
  return out;
}

/** Safely hydrate any stored or remote JSONB room state with clean defaults. */
export function normalizeRoomState(raw: unknown): AppState | null {
  if (!raw || typeof raw !== "object") return null;
  const parsed = raw as Partial<AppState> & {
    messages?: LegacyChatMessage[];
    room?: Partial<AppState["room"]> & { showBudgetInSidebar?: boolean };
  };
  if (parsed.version !== 5) return null;

  const members = Array.isArray(parsed.members)
    ? parsed.members.map((m) => ({
        ...m,
        userId: typeof m.userId === "string" && m.userId ? m.userId : undefined,
        role: m.role === "admin" || m.role === "member" ? m.role : undefined,
        color: isValidMemberColor(m.color) ? m.color : undefined,
      }))
    : [];
  const memberIds = members.map((m) => m.id);
  const resolvedAdminId =
    typeof parsed.adminMemberId === "string" && memberIds.includes(parsed.adminMemberId)
      ? parsed.adminMemberId
      : (memberIds[0] ?? "");

  const rawRoom = parsed.room;
  const resolvedRequireProof =
    typeof rawRoom?.requireTransactionProof === "boolean" ? rawRoom.requireTransactionProof : true;

  const roomName = rawRoom?.name ?? "";
  const roomCode =
    typeof parsed.roomCode === "string" && parsed.roomCode.trim()
      ? normalizeRoomCode(parsed.roomCode)
      : normalizeRoomCode(roomName) || "kamar-sekamar";

  const stateVersion =
    typeof parsed.stateVersion === "number" && Number.isFinite(parsed.stateVersion) && parsed.stateVersion >= 1
      ? Math.floor(parsed.stateVersion)
      : 1;

  const rawMsgs = Array.isArray(parsed.chatMessages) ? parsed.chatMessages : parsed.messages;

  const isDemo = Boolean(parsed.isDemo);
  const fallbackBudget = isDemo ? DEFAULT_DEMO_MONTHLY_BUDGET : DEFAULT_MONTHLY_BUDGET;

  return {
    version: 5,
    roomCode,
    roomPassword: typeof parsed.roomPassword === "string" ? parsed.roomPassword : "",
    stateVersion,
    adminMemberId: resolvedAdminId,
    room: {
      name: roomName,
      description: typeof rawRoom?.description === "string" ? rawRoom.description : "",
      type: rawRoom?.type ?? "Kost",
      budget: typeof rawRoom?.budget === "number" ? rawRoom.budget : fallbackBudget,
      reminderTime: rawRoom?.reminderTime ?? "07:00",
      requireProof: Boolean(rawRoom?.requireProof),
      requireTransactionProof: resolvedRequireProof,
      budgetEnabled: true,
    },
    members,
    chores: Array.isArray(parsed.chores) ? parsed.chores.map((c) => normalizeChore(c, memberIds)) : [],
    expenses: Array.isArray(parsed.expenses) ? parsed.expenses.map(normalizeExpense) : [],
    chatMessages: normalizeChatMessages(rawMsgs),
    isDemo,
  };
}

function clearOldKeys(): void {
  try {
    for (const k of OLD_KEYS) localStorage.removeItem(k);
  } catch {
    // ignore
  }
}

function loadRoomFromLocal(): AppState | null {
  try {
    clearOldKeys();
    const raw = localStorage.getItem(ROOM_KEY);
    if (!raw) return null;
    return normalizeRoomState(JSON.parse(raw));
  } catch {
    return null;
  }
}

function writeRoomToLocal(next: AppState | null): void {
  try {
    if (next) {
      const key = next.isDemo ? DEMO_ROOM_KEY : ROOM_KEY;
      localStorage.setItem(key, JSON.stringify(next));
    } else {
      localStorage.removeItem(ROOM_KEY);
    }
  } catch (err) {
    if (typeof window !== "undefined") {
      const isQuota =
        err instanceof DOMException &&
        (err.name === "QuotaExceededError" || err.name === "NS_ERROR_DOM_QUOTA_REACHED" || err.code === 22);
      if (isQuota) {
        window.alert(
          "Penyimpanan browser penuh sehingga foto bukti tidak bisa disimpan. Coba batalkan beberapa catatan lama atau gunakan foto berukuran lebih kecil.",
        );
      }
    }
  }
}

export function loadDemoRoomFromLocal(): AppState | null {
  try {
    for (const oldKey of LEGACY_DEMO_ROOM_KEYS) {
      localStorage.removeItem(oldKey);
    }
    const raw = localStorage.getItem(DEMO_ROOM_KEY);
    if (!raw) return null;
    const normalized = normalizeRoomState(JSON.parse(raw));
    if (!normalized) return null;
    const migratedBudget =
      normalized.room.budget === 100000 ? DEFAULT_DEMO_MONTHLY_BUDGET : normalized.room.budget;
    return {
      ...normalized,
      isDemo: true,
      room: { ...normalized.room, budget: migratedBudget },
    };
  } catch {
    return null;
  }
}

export function clearDemoRoomFromLocal(): void {
  try {
    for (const oldKey of LEGACY_DEMO_ROOM_KEYS) {
      localStorage.removeItem(oldKey);
    }
    localStorage.removeItem(DEMO_ROOM_KEY);
  } catch {
    // ignore
  }
}

function pushToSupabase(next: AppState): void {
  // Never push isolated synthetic demo state to Supabase
  if (!supabase || !next.roomCode || next.isDemo) return;
  const sanitized: AppState = { ...next, roomPassword: "" };
  void supabase
    .from("rooms")
    .update({
      name: sanitized.room.name || sanitized.roomCode,
      description: sanitized.room.description ?? "",
      state: sanitized,
      updated_at: new Date().toISOString(),
    })
    .eq("code", sanitized.roomCode)
    .then(({ error }) => {
      if (error) {
        console.warn("[Sekamar sync] update error:", error.message);
      }
    });
}

function initMultiTabSync(): void {
  if (syncInitialized || typeof window === "undefined") return;
  syncInitialized = true;

  const reloadFromStorage = () => {
    if (cache?.isDemo) {
      cache = loadDemoRoomFromLocal() ?? cache;
    } else {
      cache = loadRoomFromLocal();
    }
    roomListeners.forEach((l) => l());
  };

  window.addEventListener("storage", (e) => {
    if (e.key === ROOM_KEY || e.key === DEMO_ROOM_KEY || e.key === null) reloadFromStorage();
    if (e.key === SESSION_KEY || e.key === null) {
      sessionCache = loadLocalSession();
      sessionListeners.forEach((l) => l());
    }
  });

  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(SYNC_CHANNEL);
      channel.onmessage = () => reloadFromStorage();
    } catch {
      channel = null;
    }
  }
}

export function subscribe(cb: () => void): () => void {
  initMultiTabSync();
  roomListeners.add(cb);
  return () => roomListeners.delete(cb);
}

export function getSnapshot(): Snapshot {
  if (cache === undefined) cache = loadRoomFromLocal();
  return cache;
}

export function getServerSnapshot(): Snapshot {
  return undefined;
}

/** Set state locally + optionally push to Supabase (default true; NEVER pushes demo state). */
export function setState(next: AppState | null, opts?: { pushRemote?: boolean }): void {
  initMultiTabSync();
  const pushRemote = (opts?.pushRemote ?? true) && !next?.isDemo;
  if (next) {
    const trimmed: AppState = { ...next, chatMessages: next.chatMessages.slice(-80) };
    cache = trimmed;
    writeRoomToLocal(trimmed);
    if (pushRemote) pushToSupabase(trimmed);
  } else {
    cache = null;
    writeRoomToLocal(null);
  }
  try {
    channel?.postMessage({ type: "sync", ts: Date.now() });
  } catch {
    // ignore closed channel
  }
  roomListeners.forEach((l) => l());
}

/** Optimistically mutate shared room state, bump stateVersion, persist locally, and upsert to Supabase (skipped for Demo Mode). */
export function updateState(fn: (s: AppState) => AppState): void {
  const cur = getSnapshot();
  if (!cur) return;
  const mutated = fn(cur);
  const next: AppState = {
    ...mutated,
    isDemo: cur.isDemo,
    stateVersion: (cur.stateVersion || 1) + 1,
    chatMessages: mutated.chatMessages.slice(-80),
  };
  setState(next, { pushRemote: !cur.isDemo });
}

/** Merge an incoming Supabase Realtime state ONLY when stateVersion is strictly newer (preserving local activeMemberId). */
export function applyIncomingRemoteState(incoming: AppState): void {
  const cur = getSnapshot();
  if (cur && cur.roomCode === incoming.roomCode && incoming.stateVersion <= cur.stateVersion) {
    return;
  }
  setState(incoming, { pushRemote: false });
}

/* ---------- Strictly Local Per-Device Session (`sekamar_session_v1`) ---------- */

function loadLocalSession(): LocalSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LocalSession>;
    if (typeof parsed.roomCode === "string" && parsed.roomCode && typeof parsed.activeMemberId === "string") {
      return { roomCode: normalizeRoomCode(parsed.roomCode), activeMemberId: parsed.activeMemberId };
    }
    return null;
  } catch {
    return null;
  }
}

export function subscribeSession(cb: () => void): () => void {
  initMultiTabSync();
  sessionListeners.add(cb);
  return () => sessionListeners.delete(cb);
}

export function getSessionSnapshot(): LocalSession | null {
  if (sessionCache === undefined) sessionCache = loadLocalSession();
  return sessionCache;
}

export function getSessionServerSnapshot(): LocalSession | null {
  return null;
}

export function setLocalSession(session: LocalSession | null): void {
  sessionCache = session;
  try {
    if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    // ignore private mode errors
  }
  sessionListeners.forEach((l) => l());
}

export function setActiveMemberId(id: string | null): void {
  const cur = getSessionSnapshot();
  const roomCode = cur?.roomCode ?? getSnapshot()?.roomCode ?? "";
  if (!id || !roomCode) {
    setLocalSession(null);
    return;
  }
  setLocalSession({ roomCode, activeMemberId: id });
}

/** Resolves the device's local active member against the current room without syncing it to RoomState. */
export function resolveActiveMemberId(state: AppState, session: LocalSession | null): string | null {
  if (session?.activeMemberId && state.members.some((m) => m.id === session.activeMemberId)) {
    return session.activeMemberId;
  }
  return state.members[0]?.id ?? null;
}

/* ---------- Live Sync Status Store ---------- */

export function subscribeSyncStatus(cb: () => void): () => void {
  syncListeners.add(cb);
  return () => syncListeners.delete(cb);
}

export function getSyncStatusSnapshot(): SyncStatus {
  return syncStatusCache;
}

export function getSyncStatusServerSnapshot(): SyncStatus {
  return "offline";
}

export function setSyncStatus(status: SyncStatus): void {
  if (syncStatusCache === status) return;
  syncStatusCache = status;
  syncListeners.forEach((l) => l());
}

export function toggleTheme(): void {
  const root = document.documentElement;
  const next = root.dataset.theme === "light" ? "dark" : "light";
  root.dataset.theme = next;
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    // ignore
  }
}
