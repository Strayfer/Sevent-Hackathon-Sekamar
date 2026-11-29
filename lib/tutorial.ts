export type TutorialScreen = "setup" | "ai";
export type TutorialSetupTab = "tugas" | "umum" | "penghuni" | "budget";
export type TutorialDirection = "next" | "prev";
export type TutorialEntryAction =
  | "open-consumption-budget"
  | "open-consumption-resources"
  | "open-waste-task"
  | "open-responsibility-report"
  | "close-modals";

export interface TutorialStep {
  id: string;
  target: string | null;
  fallbackTarget?: string;
  requiresPreview?: boolean;
  entryAction?: TutorialEntryAction;
  screen: TutorialScreen;
  setupTab?: TutorialSetupTab;
  setupMode?: "ai" | "manual";
  mobileDrawer?: boolean;
  textId: string;
  textEn: string;
}

export const TUTORIAL_DONE_KEY = "sekamar:tutorialDone";

export const TUTORIAL_STEPS: readonly TutorialStep[] = [
  {
    id: "setup-ai-box",
    target: "setup-ai-box",
    screen: "setup",
    setupTab: "tugas",
    setupMode: "ai",
    textId:
      "Jelaskan rencana kamarmu di sini. AI memahami bahasa sehari-hari. Variabel yang dikenali: nama tugas; jenis giliran (Piket Bergilir = selama N hari, Tugas Rutin = tiap N hari, Giliran Beli = saat habis); siapa mulai duluan (sebut nama, jika tidak giliran awal dibagi rata); nominal (20rb/100rb/1,5jt — kosong = estimasi wajar); batas konsumsi bulanan; dan wajib bukti struk.",
    textEn:
      "Describe your room plan here. The AI understands everyday language: task names; turn type (Rotating Shift = for N days, Recurring Task = every N days, Purchase Turn = when out); who starts first (name someone, otherwise turns are split evenly); amounts (20k/100k/1.5m — blank = reasonable estimate); monthly spending cap; and receipt proof requirement.",
  },
  {
    id: "setup-ai-input",
    target: "setup-ai-input",
    screen: "setup",
    setupTab: "tugas",
    setupMode: "ai",
    textId:
      "Tulis rencanamu sendiri di sini, misalnya 'Buang sampah piket 2 hari, beli galon 20rb'. Tekan Enter untuk kirim.",
    textEn:
      "Write your own plan here, e.g. 'Take out trash every 2 days, buy water 20k'. Press Enter.",
  },
  {
    id: "setup-preview",
    target: "setup-preview",
    requiresPreview: true,
    screen: "setup",
    setupTab: "tugas",
    setupMode: "ai",
    textId: "Pratinjau jadwal & giliran. Periksa urutan dan biaya sebelum diterapkan.",
    textEn: "Schedule & rotation preview. Review the turn order and costs before applying.",
  },
  {
    id: "setup-mode-switch",
    target: "setup-mode-switch",
    screen: "setup",
    setupTab: "tugas",
    setupMode: "manual",
    textId: "Mode Manual: sunting nama, mode, durasi, urutan giliran, dan biaya sendiri.",
    textEn: "Manual Mode: edit task names, rotation mode, duration, turn order, and costs yourself.",
  },
  {
    id: "tab-umum",
    target: "tab-umum",
    screen: "setup",
    setupTab: "umum",
    textId: "Nama, deskripsi, dan tipe hunian kamar.",
    textEn: "Room name, description, and housing type.",
  },
  {
    id: "umum-reminder",
    target: "umum-reminder",
    screen: "setup",
    setupTab: "umum",
    textId: "Jam pengingat harian (bawaan 07:00) diatur di sini sebagai acuan jadwal piket.",
    textEn: "Daily reminder time (default 07:00) is configured here for rotating shift schedules.",
  },
  {
    id: "umum-proof",
    target: "umum-proof",
    screen: "setup",
    setupTab: "umum",
    textId:
      "Wajib bukti transaksi: semua penghuni, termasuk admin, harus mengunggah struk/QRIS valid untuk tugas berbayar.",
    textEn:
      "Require transaction proof: all roommates, including admins, must upload a valid receipt/QRIS for paid tasks.",
  },
  {
    id: "tab-penghuni",
    target: "tab-penghuni",
    screen: "setup",
    setupTab: "penghuni",
    textId: "Kelola penghuni kamar.",
    textEn: "Manage room members.",
  },
  {
    id: "penghuni-invites",
    target: "penghuni-invites",
    screen: "setup",
    setupTab: "penghuni",
    textId:
      "Bagikan tautan undangan privat agar teman bergabung. Di sini juga warna nama, QRIS, status Sedang Pergi, dan transfer admin.",
    textEn:
      "Share private invite links so roommates can join. You can also set name colors, QRIS, Away status, and transfer admin here.",
  },
  {
    id: "tab-budget",
    target: "tab-budget",
    screen: "setup",
    setupTab: "budget",
    textId: "Pantau konsumsi bulanan, proyeksi pengeluaran, dan batas opsional di tab Konsumsi.",
    textEn: "Monitor monthly consumption, spending projection, and optional cap in the Consumption tab.",
  },
  {
    id: "budget-cap",
    target: "budget-cap",
    screen: "setup",
    setupTab: "budget",
    textId: "Tetapkan batas pengeluaran opsional (0 = Tanpa batas); rincian kategori dan kejadian sumber daya terisi otomatis.",
    textEn: "Set an optional spending cap (0 = No cap); category and resource-event breakdowns fill in automatically.",
  },
  {
    id: "chat-composer",
    target: "chat-composer",
    entryAction: "close-modals",
    screen: "ai",
    mobileDrawer: false,
    textId:
      "Catat lewat chat: 'Beli galon 20rb', 'sapu selesai', 'pulang kampung'. Lampirkan struk bila kamar mewajibkan bukti.",
    textEn:
      "Log via chat: 'Bought water 20k', 'sweeping done', 'away for weekend'. Attach a receipt if your room requires proof.",
  },
  {
    id: "sitrep-personal",
    target: "sitrep-personal",
    entryAction: "close-modals",
    screen: "ai",
    mobileDrawer: false,
    textId: "Bagian atas kartu ini adalah giliranmu: tugas yang menjadi tanggung jawabmu hari ini.",
    textEn: "The top section of this card shows your turns: tasks you are responsible for today.",
  },
  {
    id: "proof-upload",
    target: "proof-upload",
    fallbackTarget: "chat-clip",
    entryAction: "close-modals",
    screen: "ai",
    mobileDrawer: false,
    textId: "Tugas berbayar meminta bukti. Lampirkan lewat tombol ini atau ikon klip di kolom chat.",
    textEn: "Paid tasks require proof. Attach a receipt via this button or the paperclip icon in the chat bar.",
  },
  {
    id: "waste-segregated",
    target: "waste-segregated",
    entryAction: "open-waste-task",
    screen: "ai",
    mobileDrawer: false,
    textId: "Centang sampah terpilah saat menyelesaikan tugas buang sampah.",
    textEn: "Tick segregated waste when completing trash duty.",
  },
  {
    id: "sitrep-roommates",
    target: "sitrep-roommates",
    entryAction: "close-modals",
    screen: "ai",
    mobileDrawer: false,
    textId: "Bagian bawah adalah giliran teman sekamar. Kamu bisa mengingatkan mereka lewat WA.",
    textEn: "The bottom section shows your roommates' turns. You can remind them via WhatsApp.",
  },
  {
    id: "nav-giliran",
    target: "nav-giliran",
    entryAction: "close-modals",
    screen: "ai",
    mobileDrawer: true,
    textId: "Semua tugas kamar beserta aksi Selesai, Unggah Bukti, dan Tukar.",
    textEn: "All room tasks along with Done, Upload Proof, and Swap actions.",
  },
  {
    id: "nav-sejarah",
    target: "nav-sejarah",
    entryAction: "close-modals",
    screen: "ai",
    mobileDrawer: true,
    textId: "Arsip aktivitas dan pengeluaran, lengkap dengan foto bukti.",
    textEn: "Archive of room activities and expenses, complete with receipt photos.",
  },
  {
    id: "nav-kalender",
    target: "nav-kalender",
    entryAction: "close-modals",
    screen: "ai",
    mobileDrawer: true,
    textId: "Proyeksi jadwal beberapa hari ke depan.",
    textEn: "Projected task schedule for upcoming days.",
  },
  {
    id: "nav-analytics",
    target: "nav-analytics",
    entryAction: "close-modals",
    screen: "ai",
    mobileDrawer: true,
    textId: "Menu Konsumsi berisi tiga tab: Anggaran, Pembelian & Limbah, dan Beban Kerja penghuni.",
    textEn: "Consumption has three tabs: Budget, Purchases & Waste, and roommate Workload.",
  },
  {
    id: "consumption-projection",
    target: "consumption-projection",
    entryAction: "open-consumption-budget",
    screen: "ai",
    mobileDrawer: false,
    textId: "Proyeksi akhir bulan memperingatkan sebelum melewati batas.",
    textEn: "The month-end projection warns you before you overspend.",
  },
  {
    id: "consumption-resources",
    target: "consumption-resources",
    entryAction: "open-consumption-resources",
    screen: "ai",
    mobileDrawer: false,
    textId: "Jumlah kejadian konsumsi sumber daya per kategori dan per penghuni.",
    textEn: "Resource-consumption event counts per category and per member.",
  },
  {
    id: "consumption-duplicates",
    target: "consumption-duplicates",
    entryAction: "open-consumption-resources",
    screen: "ai",
    mobileDrawer: false,
    textId: "Peringatan bila pembelian berulang tercatat lebih dari sekali dalam 7 hari.",
    textEn: "Warns when a repeat purchase is logged more than once in 7 days.",
  },
  {
    id: "responsibility-report",
    target: "responsibility-report",
    entryAction: "open-responsibility-report",
    screen: "ai",
    mobileDrawer: false,
    textId: "Laporan konsumsi bertanggung jawab, siap dibagikan ke WhatsApp.",
    textEn: "A responsible-consumption report, ready to share to WhatsApp.",
  },
  {
    id: "finish",
    target: null,
    entryAction: "close-modals",
    screen: "ai",
    mobileDrawer: false,
    textId: "Selesai! Tutorial bisa diputar ulang kapan saja dari tab Umum.",
    textEn: "All set! You can replay this tutorial anytime from the General tab.",
  },
] as const;

export interface TutorialSnapshot {
  active: boolean;
  stepIndex: number;
  userId: string | null;
  sessionId: number;
  direction: TutorialDirection;
  hasPreview: boolean;
}

const SERVER_SNAPSHOT: TutorialSnapshot = {
  active: false,
  stepIndex: 0,
  userId: null,
  sessionId: 0,
  direction: "next",
  hasPreview: false,
};

let snapshot: TutorialSnapshot = SERVER_SNAPSHOT;
const listeners = new Set<() => void>();

function emit(): void {
  listeners.forEach((cb) => cb());
}

function readDoneMap(): Record<string, boolean> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(TUTORIAL_DONE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, boolean>;
    }
    return {};
  } catch {
    return {};
  }
}

export function isTutorialDone(userId: string | null | undefined): boolean {
  if (!userId) return false;
  return Boolean(readDoneMap()[userId]);
}

export function markTutorialDone(userId: string | null | undefined): void {
  if (!userId || typeof window === "undefined") return;
  try {
    const map = readDoneMap();
    map[userId] = true;
    window.localStorage.setItem(TUTORIAL_DONE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

export function subscribeTutorial(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function getTutorialSnapshot(): TutorialSnapshot {
  return snapshot;
}

export function getTutorialServerSnapshot(): TutorialSnapshot {
  return SERVER_SNAPSHOT;
}

export function startTutorial(userId: string | null = null): void {
  snapshot = {
    active: true,
    stepIndex: 0,
    userId,
    sessionId: snapshot.sessionId + 1,
    direction: "next",
    hasPreview: snapshot.hasPreview,
  };
  emit();
}

function findNextStepIndex(fromIndex: number, direction: TutorialDirection, hasPreview: boolean): number | null {
  const delta = direction === "next" ? 1 : -1;
  let idx = fromIndex + delta;
  while (idx >= 0 && idx < TUTORIAL_STEPS.length) {
    const candidate = TUTORIAL_STEPS[idx];
    if (candidate.requiresPreview && !hasPreview) {
      idx += delta;
      continue;
    }
    return idx;
  }
  return null;
}

export function nextTutorialStep(): void {
  if (!snapshot.active) return;
  const nextIdx = findNextStepIndex(snapshot.stepIndex, "next", snapshot.hasPreview);
  if (nextIdx === null) {
    completeTutorial();
    return;
  }
  snapshot = { ...snapshot, stepIndex: nextIdx, direction: "next" };
  emit();
}

export function prevTutorialStep(): void {
  if (!snapshot.active) return;
  const prevIdx = findNextStepIndex(snapshot.stepIndex, "prev", snapshot.hasPreview);
  if (prevIdx === null) return;
  snapshot = { ...snapshot, stepIndex: prevIdx, direction: "prev" };
  emit();
}

/** Auto-advance to the setup-preview step when Mode AI preview becomes ready during early setup steps. */
export function setTutorialPreviewReady(ready: boolean): void {
  const wasReady = snapshot.hasPreview;
  if (wasReady === ready && !ready) return;

  let nextIndex = snapshot.stepIndex;
  if (ready && !wasReady && snapshot.active) {
    const curStep = TUTORIAL_STEPS[snapshot.stepIndex];
    const previewIdx = TUTORIAL_STEPS.findIndex((s) => s.id === "setup-preview");
    if (
      previewIdx >= 0 &&
      curStep &&
      (curStep.id === "setup-ai-box" || curStep.id === "setup-ai-input")
    ) {
      nextIndex = previewIdx;
    }
  }

  snapshot = {
    ...snapshot,
    hasPreview: ready,
    stepIndex: nextIndex,
    direction: "next",
  };
  emit();
}

type TutorialActionRunner = (step: TutorialStep) => void;
let actionRunner: TutorialActionRunner | null = null;

export function registerTutorialActionRunner(fn: TutorialActionRunner | null): () => void {
  actionRunner = fn;
  return () => {
    if (actionRunner === fn) actionRunner = null;
  };
}

export function runTutorialEntryAction(step: TutorialStep | null): void {
  if (step && actionRunner) actionRunner(step);
}

export function skipTutorial(): void {
  if (!snapshot.active) return;
  markTutorialDone(snapshot.userId);
  snapshot = { ...snapshot, active: false, stepIndex: 0 };
  emit();
}

export function completeTutorial(): void {
  if (!snapshot.active) return;
  markTutorialDone(snapshot.userId);
  snapshot = { ...snapshot, active: false, stepIndex: 0 };
  emit();
}

export function closeTutorialWithoutComplete(): void {
  if (!snapshot.active) return;
  snapshot = { ...snapshot, active: false, stepIndex: 0 };
  emit();
}

export function getCurrentTutorialStep(snap: TutorialSnapshot = snapshot): TutorialStep | null {
  if (!snap.active) return null;
  return TUTORIAL_STEPS[snap.stepIndex] ?? null;
}
