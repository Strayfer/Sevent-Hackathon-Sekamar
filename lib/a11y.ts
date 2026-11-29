"use client";

export type TextScale = "normal" | "large" | "extra";

export interface A11yPrefs {
  textScale: TextScale;
  highContrast: boolean;
  reduceMotion: boolean;
  autoSpeak: boolean;
}

const KEY = "sekamar:a11y";

const DEFAULTS: A11yPrefs = {
  textScale: "normal",
  highContrast: false,
  reduceMotion: false,
  autoSpeak: false,
};

let cache: A11yPrefs | undefined;
const listeners = new Set<() => void>();

function applyDom(p: A11yPrefs): void {
  if (typeof document === "undefined") return;
  const d = document.documentElement;
  if (p.textScale === "normal") delete d.dataset.textScale;
  else d.dataset.textScale = p.textScale;

  if (p.highContrast) d.dataset.contrast = "high";
  else delete d.dataset.contrast;

  if (p.reduceMotion) d.dataset.reduceMotion = "true";
  else delete d.dataset.reduceMotion;
}

function load(): A11yPrefs {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) {
      const osReduce =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      return { ...DEFAULTS, reduceMotion: !!osReduce };
    }
    const parsed = JSON.parse(raw) as Partial<A11yPrefs>;
    return {
      textScale:
        parsed.textScale === "large" || parsed.textScale === "extra"
          ? parsed.textScale
          : "normal",
      highContrast: !!parsed.highContrast,
      reduceMotion: !!parsed.reduceMotion,
      autoSpeak: !!parsed.autoSpeak,
    };
  } catch {
    return DEFAULTS;
  }
}

export function subscribeA11y(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function getA11ySnapshot(): A11yPrefs {
  if (cache === undefined) {
    cache = load();
    applyDom(cache);
  }
  return cache;
}

export function getA11yServerSnapshot(): A11yPrefs {
  return DEFAULTS;
}

export function updateA11y(patch: Partial<A11yPrefs>): void {
  const next = { ...getA11ySnapshot(), ...patch };
  cache = next;
  applyDom(next);
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
  listeners.forEach((l) => l());
}

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function stopSpeaking(): void {
  if (!isSpeechSynthesisSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // ignore
  }
}

export function speakIndonesian(text: string, onEnd?: () => void): boolean {
  if (!isSpeechSynthesisSupported() || !text.trim()) return false;
  try {
    const synth = window.speechSynthesis;
    synth.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "id-ID";
    utter.rate = 1.0;
    const voices = synth.getVoices();
    const idVoice = voices.find((v) => v.lang.toLowerCase().startsWith("id"));
    if (idVoice) utter.voice = idVoice;
    if (onEnd) {
      utter.onend = onEnd;
      utter.onerror = onEnd;
    }
    synth.speak(utter);
    return true;
  } catch {
    return false;
  }
}
