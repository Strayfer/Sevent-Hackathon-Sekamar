"use client";

import { useSyncExternalStore } from "react";

export type Lang = "id" | "en";

const LANG_KEY = "sekamar:lang";

let cache: Lang | undefined;
const listeners = new Set<() => void>();

function loadLang(): Lang {
  if (typeof window === "undefined") return "id";
  try {
    const raw = localStorage.getItem(LANG_KEY);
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

export function getLangServerSnapshot(): Lang {
  return "id";
}

export function setLang(next: Lang): void {
  cache = next;
  if (typeof document !== "undefined") {
    document.documentElement.lang = next;
  }
  try {
    localStorage.setItem(LANG_KEY, next);
  } catch {
    // ignore storage errors
  }
  listeners.forEach((l) => l());
}

export function useLang(): Lang {
  return useSyncExternalStore(subscribeLang, getLangSnapshot, getLangServerSnapshot);
}

/** Concise inline translator helper for ID / EN copy. */
export function tr(lang: Lang, idText: string, enText: string): string {
  return lang === "en" ? enText : idText;
}
