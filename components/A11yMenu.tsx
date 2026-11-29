"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Accessibility, Volume2, VolumeX, X } from "lucide-react";
import { Toggle } from "./ui";
import {
  getA11yServerSnapshot,
  getA11ySnapshot,
  isSpeechSynthesisSupported,
  stopSpeaking,
  subscribeA11y,
  updateA11y,
  type TextScale,
} from "@/lib/a11y";

const SCALES: { value: TextScale; label: string; pct: string }[] = [
  { value: "normal", label: "Normal", pct: "100%" },
  { value: "large", label: "Besar", pct: "115%" },
  { value: "extra", label: "Ekstra", pct: "128%" },
];

const emptySub = () => () => {};

export default function A11yMenu({
  placement = "bottom-right",
}: {
  placement?: "bottom-right" | "top-left";
}) {
  const [open, setOpen] = useState(false);
  const prefs = useSyncExternalStore(subscribeA11y, getA11ySnapshot, getA11yServerSnapshot);
  const ttsSupported = useSyncExternalStore(emptySub, isSpeechSynthesisSupported, () => false);
  const wrapRef = useRef<HTMLDivElement>(null);

  const hasActive =
    prefs.textScale !== "normal" || prefs.highContrast || prefs.reduceMotion || prefs.autoSpeak;

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    function onDown(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
    };
  }, [open]);

  const posClass =
    placement === "top-left"
      ? "bottom-full left-0 mb-2"
      : "right-0 top-full mt-2";

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        className="btn btn-secondary btn-icon btn-sm relative"
        onClick={() => setOpen((v) => !v)}
        aria-label="Pengaturan Aksesibilitas"
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Pengaturan Aksesibilitas"
      >
        <Accessibility size={16} />
        {hasActive && (
          <span
            aria-hidden="true"
            className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-accent"
          />
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-modal="false"
          aria-label="Pengaturan Aksesibilitas"
          className={`card animate-rise absolute z-50 w-72 max-w-[calc(100vw-2rem)] p-4 ${posClass}`}
        >
          <div className="mb-3 flex items-center justify-between gap-2 border-b border-line pb-2.5">
            <p className="title-soft flex items-center gap-2 text-sm font-semibold">
              <Accessibility size={16} className="text-accent" />
              Aksesibilitas
            </p>
            <button
              type="button"
              className="btn btn-ghost btn-icon btn-sm"
              onClick={() => setOpen(false)}
              aria-label="Tutup menu aksesibilitas"
            >
              <X size={15} />
            </button>
          </div>

          <div className="flex flex-col gap-3.5 text-left">
            <div>
              <p className="mb-1.5 text-xs font-semibold text-muted">Ukuran Teks</p>
              <div
                className="grid grid-cols-3 gap-1 rounded-xl border border-line bg-surface2 p-1"
                role="radiogroup"
                aria-label="Ukuran Teks"
              >
                {SCALES.map((s) => {
                  const active = prefs.textScale === s.value;
                  return (
                    <button
                      key={s.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => updateA11y({ textScale: s.value })}
                      className={`rounded-lg px-2 py-1.5 text-center text-xs font-semibold transition-colors ${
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

            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold">Kontras Tinggi</p>
                <p className="text-[11px] text-subtle">Garis tegas & teks kontras WCAG AAA</p>
              </div>
              <Toggle
                checked={prefs.highContrast}
                label="Aktifkan Kontras Tinggi"
                onChange={(v) => updateA11y({ highContrast: v })}
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold">Kurangi Animasi</p>
                <p className="text-[11px] text-subtle">Matikan transisi dan gerak kartu</p>
              </div>
              <Toggle
                checked={prefs.reduceMotion}
                label="Kurangi Animasi"
                onChange={(v) => updateA11y({ reduceMotion: v })}
              />
            </div>

            <div className="border-t border-line pt-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-xs font-semibold">
                    <Volume2 size={13} className="text-accent" />
                    Bacakan Balasan Otomatis
                  </p>
                  <p className="text-[11px] text-subtle">
                    {ttsSupported
                      ? "Bacakan balasan AI baru dalam bahasa Indonesia"
                      : "Pembaca suara tidak didukung di browser ini"}
                  </p>
                </div>
                <Toggle
                  checked={prefs.autoSpeak && ttsSupported}
                  label="Bacakan Balasan Otomatis"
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
                  className="btn btn-secondary btn-sm mt-2.5 w-full"
                  onClick={stopSpeaking}
                >
                  <VolumeX size={14} />
                  Hentikan Suara
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
