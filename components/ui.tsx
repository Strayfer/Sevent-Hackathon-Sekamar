"use client";

import { useEffect } from "react";
import { createPortal } from "react-dom";
import { Droplets, ListChecks, SprayCan, Trash2, X, Zap } from "lucide-react";
import { initials } from "@/lib/format";
import { tr, useLang } from "@/lib/i18n";

/** Crisp SK brand mark using /sekamar-logo.png inside a clean circular badge */
export function Logo({ size = 32 }: { size?: number }) {
  return (
    <span
      style={{ width: size, height: size }}
      className="icon-badge icon-badge-sage overflow-hidden p-0"
      aria-hidden="true"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/sekamar-logo.png"
        alt="Sekamar"
        width={size}
        height={size}
        className="h-full w-full object-cover"
      />
    </span>
  );
}

/** Compact inline SK brand emblem (replaces generic AI sparkle star icons) */
export function BrandMark({ size = 14, className = "" }: { size?: number; className?: string }) {
  return (
    <span
      style={{ width: size, height: size }}
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full ring-1 ring-inset ring-[var(--line)] ${className}`}
      aria-hidden="true"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/sekamar-logo.png" alt="" width={size} height={size} className="h-full w-full object-cover" />
    </span>
  );
}

/** Crisp circular icon badge for cards, shortcuts, and status rows */
export function IconBadge({
  children,
  size = "sm",
  tone = "default",
  className = "",
}: {
  children: React.ReactNode;
  size?: "sm" | "md" | "lg";
  tone?: "default" | "sage";
  className?: string;
}) {
  const dim = size === "lg" ? "w-12 h-12" : size === "md" ? "w-10 h-10" : "w-8 h-8";
  return (
    <span
      className={`icon-badge ${dim} ${tone === "sage" ? "icon-badge-sage" : ""} ${className}`}
      aria-hidden="true"
    >
      {children}
    </span>
  );
}

/** Semantic Lucide icon matched to everyday roommate tasks (no abstract hardware icons) */
export function ChoreIcon({ name, size = 15 }: { name: string; size?: number }) {
  const lower = name.toLowerCase();
  if (/sampah/.test(lower)) return <Trash2 size={size} />;
  if (/galon|air/.test(lower)) return <Droplets size={size} />;
  if (/listrik|token|pln/.test(lower)) return <Zap size={size} />;
  if (/sapu|pel|bersih|mandi|dapur|vakum/.test(lower)) return <SprayCan size={size} />;
  return <ListChecks size={size} />;
}

export function Toggle({
  checked,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange(!checked);
      }}
      className={`relative h-6 w-11 shrink-0 rounded-full border border-line transition-colors ${
        checked ? "bg-accent" : "bg-surface2"
      } ${disabled ? "cursor-not-allowed opacity-50" : ""}`}
    >
      <span
        className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
          checked ? "left-[22px]" : "left-0.5"
        }`}
      />
    </button>
  );
}

const AVATAR_TONES = [
  "bg-accent-soft text-accent",
  "bg-ok-soft text-ok",
  "bg-warn-soft text-warn",
  "bg-bad-soft text-bad",
];

export function Avatar({ name, index = 0, size = 28 }: { name: string; index?: number; size?: number }) {
  return (
    <span
      style={{ width: size, height: size, fontSize: Math.max(10, Math.round(size * 0.42)) }}
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${
        AVATAR_TONES[index % AVATAR_TONES.length]
      }`}
    >
      {initials(name)}
    </span>
  );
}

export function Modal({
  title,
  subtitle,
  maxWidth = "md",
  footer,
  onClose,
  children,
}: {
  title: string;
  subtitle?: string;
  maxWidth?: "md" | "lg" | "xl";
  footer?: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
}) {
  const lang = useLang();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const widthCls =
    maxWidth === "xl" ? "sm:max-w-3xl" : maxWidth === "lg" ? "sm:max-w-lg" : "sm:max-w-md";

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div
        className="absolute inset-0 backdrop-blur-xs"
        style={{ background: "var(--scrim)" }}
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`card animate-rise relative flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-2xl ${widthCls} sm:rounded-2xl`}
      >
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="section-title text-[15.5px] leading-snug">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-muted">{subtitle}</p>}
          </div>
          <button
            type="button"
            className="btn btn-ghost btn-icon btn-sm shrink-0 rounded-full"
            onClick={onClose}
            aria-label={tr(lang, "Tutup", "Close")}
          >
            <X size={16} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-5">{children}</div>
        {footer && (
          <div className="shrink-0 border-t border-line px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 sm:pb-3">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

export function SectionTitle({
  icon,
  title,
  hint,
}: {
  icon: React.ReactNode;
  title: string;
  hint?: string;
}) {
  return (
    <div className="mb-4 flex items-start gap-3">
      <IconBadge size="sm">{icon}</IconBadge>
      <div>
        <h2 className="section-title text-[15px] leading-tight">{title}</h2>
        {hint && <p className="mt-0.5 text-xs text-subtle">{hint}</p>}
      </div>
    </div>
  );
}
