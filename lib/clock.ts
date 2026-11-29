const DEMO_OFFSET_KEY = "sekamar:demoOffset";
const DAY_MS = 86_400_000;

let cachedOffset: number | undefined;
let storageInitialized = false;
const listeners = new Set<() => void>();

function normalizeOffset(raw: unknown): number {
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num)) return 0;
  return Math.max(-3650, Math.min(3650, Math.trunc(num)));
}

function readStoredOffset(): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = window.localStorage.getItem(DEMO_OFFSET_KEY);
    if (!raw) return 0;
    return normalizeOffset(parseInt(raw, 10));
  } catch {
    return 0;
  }
}

function initStorageListener(): void {
  if (storageInitialized || typeof window === "undefined") return;
  storageInitialized = true;
  window.addEventListener("storage", (e) => {
    if (e.key === DEMO_OFFSET_KEY || e.key === null) {
      cachedOffset = readStoredOffset();
      listeners.forEach((cb) => cb());
    }
  });
}

export function getOffsetDays(): number {
  if (typeof window === "undefined") return 0;
  initStorageListener();
  if (cachedOffset === undefined) {
    cachedOffset = readStoredOffset();
  }
  return cachedOffset;
}

export function getServerOffsetDays(): number {
  return 0;
}

export function setOffsetDays(days: number): void {
  const next = normalizeOffset(days);
  cachedOffset = next;
  if (typeof window !== "undefined") {
    initStorageListener();
    try {
      if (next === 0) window.localStorage.removeItem(DEMO_OFFSET_KEY);
      else window.localStorage.setItem(DEMO_OFFSET_KEY, String(next));
    } catch {
      // ignore storage write failures in private mode
    }
  }
  listeners.forEach((cb) => cb());
}

export function subscribe(cb: () => void): () => void {
  initStorageListener();
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export const subscribeClock = subscribe;

/** Current time shifted by local browser demo offset (strictly per-browser, never synced to Supabase). */
export function getNow(): Date {
  return new Date(Date.now() + getOffsetDays() * DAY_MS);
}

/** Role-safe helper: only Admin accounts receive the simulated demo clock offset; regular members always see real time. */
export function getEffectiveNow(isAdmin: boolean): Date {
  return isAdmin ? getNow() : new Date();
}
