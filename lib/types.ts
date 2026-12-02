export type Screen = "masuk" | "setup" | "ai";
export type RoomType = "Asrama" | "Kost" | "Kontrakan" | "Apartemen";
export type Category = "Listrik" | "Air" | "Pangan" | "Kebersihan" | "Amenitas" | "Lainnya";
export type ChoreMode = "shift" | "interval" | "event";
export type SyncStatus = "connecting" | "synced" | "offline";
export type MemberColor = "emerald" | "sky" | "violet" | "amber" | "rose" | "cyan" | "orange";

export interface Qris {
  image: string; // small compressed JPEG / SVG data URL
  accountName: string;
  hash: string;
  verified: boolean;
}

export interface Member {
  id: string;
  userId?: string;
  role?: "admin" | "member";
  name: string;
  away: boolean;
  qris: Qris | null;
  color?: MemberColor;
}

export interface UserProfile {
  id: string;
  email: string;
  displayName: string;
}

export interface RoomMembershipSummary {
  roomCode: string;
  roomName: string;
  description: string;
  role: "admin" | "member";
  memberId: string;
  memberCount: number;
  updatedAt: string;
}

export interface RoomInviteRecord {
  id: string;
  roomCode: string;
  label: string;
  createdAt: string;
  expiresAt: string;
  maxUses: number;
  usedCount: number;
  revokedAt: string | null;
  claimMemberId: string | null;
}

export interface PeriodOverride {
  periodIndex: number;
  memberId: string;
}

export interface Chore {
  id: string;
  name: string;
  mode: ChoreMode; // "shift" (Piket Bergilir) | "interval" (Tugas Rutin) | "event" (Giliran Beli)
  rotationOrder: string[]; // ordered member IDs
  durationDays: number; // used by mode === "shift" (>= 1)
  periodStartDate: string; // local "YYYY-MM-DD", anchor for mode === "shift"
  periodOverride?: PeriodOverride; // current-period swap override for mode === "shift"
  intervalDays: number; // used by mode === "interval" (>= 1)
  lastDoneAt?: string; // local "YYYY-MM-DD", used by mode === "interval"
  currentAssigneeId: string; // used by mode === "interval" and mode === "event"
  cost: number;
  category: Category;
  isPatungan: boolean; // default false (pay on your own)
}

export interface ProofMeta {
  fileName: string;
  size: number;
  type: string;
  hash: string;
}

export interface VerifyReceiptResult {
  isValidReceipt: boolean;
  amount: number | null;
  merchant?: string;
  itemGuess?: string;
  summary: string;
  fallback?: boolean;
}

/** Per-member status inside an opt-in standalone Patungan bill (never netted across bills). */
export interface PatunganShare {
  memberId: string;
  amount: number;
  paid: boolean;
  paidAt?: number;
  proof?: ProofMeta;
}

export type ChoreActionKind = "interval_done" | "event_done";

/** Unified room activity / expense log entry (pay-on-your-own by default). */
export interface Expense {
  id: string;
  title: string;
  category: Category;
  amount: number; // 0 for free completed chores
  paidBy: string;
  isPatungan: boolean;
  shares?: PatunganShare[]; // populated ONLY when isPatungan === true
  choreId?: string;
  choreAction?: ChoreActionKind;
  previousAssigneeId?: string;
  previousLastDoneAt?: string;
  createdAt: number;
  cancelled: boolean;
  receipt?: ProofMeta;
  proofImageUrl?: string; // compressed JPEG base64 data URL (~40–80 KB)
  proofImage?: string; // legacy alias hydrated into proofImageUrl
  ocrSummary?: string;
  wasteSegregated?: boolean;
}

export interface ReminderItem {
  kind: "chore" | "patungan" | "budget" | "ok";
  title: string;
  detail: string;
  level: "info" | "warn" | "bad";
  choreId?: string;
  billId?: string;
}

export type BudgetStatus = "aman" | "hampir" | "lewat";

export type ChatCard =
  | { type: "entry"; expenseId: string }
  | { type: "budget"; total: number; target: number; pct: number; status: BudgetStatus }
  | { type: "budget_chart" }
  | { type: "reminder"; items: ReminderItem[] }
  | { type: "chores" }
  | { type: "sejarah" }
  | { type: "patungan"; billId?: string }
  | { type: "manual_cta" }
  | { type: "calendar_cta" }
  | { type: "responsibility" }
  | {
      type: "duplicate_confirm";
      choreId: string;
      choreName: string;
      lastPaidByName: string;
      daysAgo: number;
      amount?: number;
      wasteSegregated?: boolean;
      rawText?: string;
    };

export type InlineChatCardType =
  | "chores"
  | "sejarah"
  | "patungan"
  | "budget"
  | "budget_chart"
  | "calendar_cta"
  | "manual_cta"
  | "responsibility"
  | "duplicate_confirm";

/** Shared synced room chat message (persisted inside RoomState). */
export interface ChatMessage {
  id: string;
  senderType: "user" | "assistant" | "system";
  senderMemberId?: string;
  senderName?: string;
  content: string;
  proofImageUrl?: string;
  proofImage?: string; // legacy alias
  ocrSummary?: string;
  card?: ChatCard;
  createdAt: string; // ISO timestamp
}

export interface ChatAction {
  type: "COMPLETE_TASK" | "LOG_EXPENSE" | "SWAP_TURN" | "TOGGLE_AWAY" | "OPEN_MODAL";
  taskId?: string;
  title?: string;
  amount?: number;
  category?: Category;
  isPatungan?: boolean;
  targetMemberId?: string;
  isAway?: boolean;
  modal?: "giliran" | "sejarah" | "kalender" | "patungan" | "catat" | "pengaturan";
}

export interface RoomSettings {
  name: string;
  description?: string;
  type: RoomType;
  budget: number;
  reminderTime: string;
  requireProof: boolean;
  requireTransactionProof: boolean;
  budgetEnabled: boolean;
}

/** Local per-browser session (NEVER synced into shared RoomState). */
export interface LocalSession {
  roomCode: string;
  activeMemberId: string;
}

/** Shared room state synced via Supabase Realtime. */
export interface AppState {
  version: 5;
  roomCode: string;
  roomPassword: string;
  stateVersion: number;
  adminMemberId: string;
  room: RoomSettings;
  members: Member[];
  chores: Chore[];
  expenses: Expense[];
  chatMessages: ChatMessage[];
  isDemo: boolean;
}

export type RoomState = AppState;
