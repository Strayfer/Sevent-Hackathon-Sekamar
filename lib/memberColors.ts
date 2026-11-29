import type { Member, MemberColor } from "./types";

export interface MemberColorOption {
  id: MemberColor;
  label: string;
  swatchCls: string;
  textCls: string;
  hex: string;
}

export const MEMBER_COLOR_OPTIONS: readonly MemberColorOption[] = [
  {
    id: "emerald",
    label: "Emerald",
    swatchCls: "bg-emerald-500",
    textCls: "text-emerald-700 dark:text-emerald-400",
    hex: "#10b981",
  },
  {
    id: "sky",
    label: "Biru",
    swatchCls: "bg-sky-500",
    textCls: "text-sky-700 dark:text-sky-400",
    hex: "#0ea5e9",
  },
  {
    id: "violet",
    label: "Ungu",
    swatchCls: "bg-violet-500",
    textCls: "text-violet-700 dark:text-violet-400",
    hex: "#8b5cf6",
  },
  {
    id: "amber",
    label: "Amber",
    swatchCls: "bg-amber-500",
    textCls: "text-amber-700 dark:text-amber-400",
    hex: "#f59e0b",
  },
  {
    id: "rose",
    label: "Rose",
    swatchCls: "bg-rose-500",
    textCls: "text-rose-700 dark:text-rose-400",
    hex: "#f43f5e",
  },
  {
    id: "cyan",
    label: "Cyan",
    swatchCls: "bg-cyan-500",
    textCls: "text-cyan-700 dark:text-cyan-400",
    hex: "#06b6d4",
  },
  {
    id: "orange",
    label: "Oranye",
    swatchCls: "bg-orange-500",
    textCls: "text-orange-700 dark:text-orange-400",
    hex: "#f97316",
  },
] as const;

const COLOR_MAP = new Map<MemberColor, MemberColorOption>(
  MEMBER_COLOR_OPTIONS.map((opt) => [opt.id, opt]),
);

export function isValidMemberColor(val: unknown): val is MemberColor {
  return typeof val === "string" && COLOR_MAP.has(val as MemberColor);
}

export function getMemberColorOption(color?: MemberColor | null): MemberColorOption | null {
  if (!color) return null;
  return COLOR_MAP.get(color) ?? null;
}

/** Returns the crisp Light/Dark readable text class for a member's chosen palette color, or fallbackCls if none set. */
export function memberNameColorClass(
  members: Member[],
  memberId: string | null | undefined,
  fallbackCls = "",
): string {
  if (!memberId) return fallbackCls;
  const m = members.find((x) => x.id === memberId);
  const opt = getMemberColorOption(m?.color);
  return opt ? opt.textCls : fallbackCls;
}

/** Returns a hex color for SVG charts: member's chosen palette hex if set, else a distinct fallback color. */
export function memberChartHex(member: Member | undefined, fallbackIndex: number): string {
  const opt = getMemberColorOption(member?.color);
  if (opt) return opt.hex;
  return MEMBER_COLOR_OPTIONS[Math.abs(fallbackIndex) % MEMBER_COLOR_OPTIONS.length].hex;
}
