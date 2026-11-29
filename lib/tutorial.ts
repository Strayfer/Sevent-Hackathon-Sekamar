export type TutorialScreen = "setup" | "ai";
export type TutorialSetupTab = "tugas" | "umum" | "penghuni" | "budget";

export interface TutorialStep {
  id: string;
  target: string | null;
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
      "Jelaskan rencana kamarmu di sini. AI memahami bahasa sehari-hari. Variabel yang dikenali: nama tugas; jenis giliran (Piket Bergilir = selama N hari, Tugas Rutin = tiap N hari, Giliran Beli = saat habis); siapa mulai duluan (sebut nama, jika tidak giliran awal dibagi rata); nominal (20rb/100rb/1,5jt — kosong = estimasi wajar); budget bulanan; dan wajib bukti struk.",
    textEn:
      "Describe your room plan here. The AI understands everyday language: task names; turn type (Rotating Shift = for N days, Routine Task = every N days, Purchase Turn = when out); who starts first (name someone, otherwise turns are split evenly); amounts (20rb/100rb/1.5jt — blank = reasonable estimate); monthly budget; and receipt proof requirement.",
  },
  {
    id: "setup-examples",
    target: "setup-examples",
    screen: "setup",
    setupTab: "tugas",
    setupMode: "ai",
    textId: "Ketuk contoh untuk mulai, atau tulis sendiri. Bisa revisi setelahnya, misalnya 'galonnya 25rb'.",
    textEn: "Tap an example to get started, or write your own. You can revise afterward, e.g. 'make the water 25rb'.",
  },
  {
    id: "setup-mode-switch",
    target: "setup-mode-switch",
    screen: "setup",
    setupTab: "tugas",
    setupMode: "ai",
    textId: "Pratinjau menampilkan urutan giliran dan biaya. Terapkan ke Kamar, atau Ubah di Manual untuk penyuntingan rinci.",
    textEn: "The preview shows rotation order and costs. Apply to Room, or switch to Manual for detailed editing.",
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
    textId: "Jam pengingat harian (bawaan 07:00) dan aturan wajib bukti transaksi diatur di sini.",
    textEn: "Daily reminder time (default 07:00) and transaction proof rules are configured here.",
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
    textId: "Aktifkan atau nonaktifkan budget bulanan.",
    textEn: "Enable or disable the monthly room budget.",
  },
  {
    id: "budget-cap",
    target: "budget-cap",
    screen: "setup",
    setupTab: "budget",
    textId: "Tetapkan batas pengeluaran; rincian per kategori otomatis terisi.",
    textEn: "Set a monthly spending cap; category breakdowns fill in automatically.",
  },
  {
    id: "chat-composer",
    target: "chat-composer",
    screen: "ai",
    mobileDrawer: false,
    textId:
      "Catat lewat chat: 'Beli galon 20rb', 'sapu selesai', 'pulang kampung'. Lampirkan struk bila kamar mewajibkan bukti.",
    textEn:
      "Log via chat: 'Beli galon 20rb', 'sapu selesai', 'pulang kampung'. Attach a receipt if your room requires proof.",
  },
  {
    id: "sitrep-card",
    target: "sitrep-card",
    screen: "ai",
    mobileDrawer: false,
    textId:
      "Pengingat harian mengikuti jam yang kamu atur. Kartu Sitrep merangkum giliranmu dan giliran teman sekamar setiap kamar dibuka.",
    textEn:
      "Daily reminders follow your configured time. The Sitrep card summarizes your turns and roommates' turns whenever you open the room.",
  },
  {
    id: "nav-giliran",
    target: "nav-giliran",
    screen: "ai",
    mobileDrawer: true,
    textId: "Semua tugas kamar beserta aksi Selesai, Unggah Bukti, dan Tukar.",
    textEn: "All room tasks along with Done, Upload Proof, and Swap actions.",
  },
  {
    id: "nav-sejarah",
    target: "nav-sejarah",
    screen: "ai",
    mobileDrawer: true,
    textId: "Arsip aktivitas dan pengeluaran, lengkap dengan foto bukti.",
    textEn: "Archive of room activities and expenses, complete with receipt photos.",
  },
  {
    id: "nav-kalender",
    target: "nav-kalender",
    screen: "ai",
    mobileDrawer: true,
    textId: "Proyeksi jadwal beberapa hari ke depan.",
    textEn: "Projected task schedule for upcoming days.",
  },
  {
    id: "nav-analytics",
    target: "nav-analytics",
    screen: "ai",
    mobileDrawer: true,
    textId: "Tiga tab: ringkasan anggaran, analitik konsumsi, dan distribusi beban kerja penghuni.",
    textEn: "Three tabs: budget overview, consumption analytics, and roommate workload distribution.",
  },
  {
    id: "finish",
    target: null,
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
}

const SERVER_SNAPSHOT: TutorialSnapshot = { active: false, stepIndex: 0, userId: null };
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
  snapshot = { active: true, stepIndex: 0, userId };
  emit();
}

export function nextTutorialStep(): void {
  if (!snapshot.active) return;
  if (snapshot.stepIndex >= TUTORIAL_STEPS.length - 1) {
    completeTutorial();
    return;
  }
  snapshot = { ...snapshot, stepIndex: snapshot.stepIndex + 1 };
  emit();
}

export function prevTutorialStep(): void {
  if (!snapshot.active || snapshot.stepIndex <= 0) return;
  snapshot = { ...snapshot, stepIndex: snapshot.stepIndex - 1 };
  emit();
}

export function skipTutorial(): void {
  if (!snapshot.active) return;
  markTutorialDone(snapshot.userId);
  snapshot = { active: false, stepIndex: 0, userId: snapshot.userId };
  emit();
}

export function completeTutorial(): void {
  if (!snapshot.active) return;
  markTutorialDone(snapshot.userId);
  snapshot = { active: false, stepIndex: 0, userId: snapshot.userId };
  emit();
}

export function closeTutorialWithoutComplete(): void {
  if (!snapshot.active) return;
  snapshot = { active: false, stepIndex: 0, userId: snapshot.userId };
  emit();
}

export function getCurrentTutorialStep(snap: TutorialSnapshot = snapshot): TutorialStep | null {
  if (!snap.active) return null;
  return TUTORIAL_STEPS[snap.stepIndex] ?? null;
}
