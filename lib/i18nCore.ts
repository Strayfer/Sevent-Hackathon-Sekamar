export type Lang = "id" | "en";

const LANG_KEY = "sekamar:lang";

let cache: Lang | undefined;
const listeners = new Set<() => void>();

function loadLang(): Lang {
  if (typeof window === "undefined") return "id";
  try {
    const raw = window.localStorage.getItem(LANG_KEY);
    return raw === "en" ? "en" : "id";
  } catch {
    return "id";
  }
}

export function subscribeLang(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function getLangSnapshot(): Lang {
  if (cache === undefined) {
    cache = loadLang();
    if (typeof document !== "undefined") {
      document.documentElement.lang = cache;
    }
  }
  return cache;
}

/** Safe isomorphic getter for current UI language (defaults to "id" on server). */
export function getLang(): Lang {
  if (typeof window === "undefined") return cache ?? "id";
  return getLangSnapshot();
}

export function getLangServerSnapshot(): Lang {
  return "id";
}

export function setLang(next: Lang): void {
  cache = next;
  if (typeof document !== "undefined") {
    document.documentElement.lang = next;
  }
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(LANG_KEY, next);
    } catch {
      // ignore storage errors
    }
  }
  listeners.forEach((l) => l());
}

/** Concise inline translator helper for ID / EN copy. */
export function tr(lang: Lang, idText: string, enText: string): string {
  return lang === "en" ? enText : idText;
}

const CATEGORY_EN: Record<string, string> = {
  Air: "Water",
  Listrik: "Electricity",
  Pangan: "Food",
  Kebersihan: "Cleaning",
  Amenitas: "Amenities",
  Lainnya: "Other",
};

/** Translate built-in Category enum labels for UI display only (never mutates stored values). */
export function categoryLabel(category: string, lang: Lang = getLang()): string {
  if (lang !== "en") return category;
  return CATEGORY_EN[category] ?? category;
}

const ROOM_TYPE_EN: Record<string, string> = {
  Asrama: "Dormitory",
  Kost: "Boarding Room",
  Kontrakan: "Shared House",
  Apartemen: "Apartment",
};

/** Translate built-in RoomType enum labels for UI display only. */
export function roomTypeLabel(type: string, lang: Lang = getLang()): string {
  if (lang !== "en") return type;
  return ROOM_TYPE_EN[type] ?? type;
}
