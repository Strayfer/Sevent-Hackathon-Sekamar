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

// Semantic badge colors (emerald for "Kamu"/done, amber for "Hari ini"/warning, rose for overdue/error)
// are reserved and excluded from auto-assignment unless a room exceeds 4 members.
export const PRIORITY_COLOR_POOL: readonly MemberColor[] = ["sky", "violet", "cyan", "orange"];
export const FALLBACK_COLOR_POOL: readonly MemberColor[] = ["emerald", "amber", "rose"];
const ALL_COLOR_POOL: readonly MemberColor[] = [...PRIORITY_COLOR_POOL, ...FALLBACK_COLOR_POOL];

const COLOR_MAP = new Map<MemberColor, MemberColorOption>(
  MEMBER_COLOR_OPTIONS.map((opt) => [opt.id, opt]),
);

function hashMemberId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function isValidMemberColor(val: unknown): val is MemberColor {
  return typeof val === "string" && COLOR_MAP.has(val as MemberColor);
}

export function getMemberColorOption(color?: MemberColor | null): MemberColorOption | null {
  if (!color) return null;
  return COLOR_MAP.get(color) ?? null;
}

/**
 * Deterministically assigns display colors to every member in a room without mutating or writing to DB.
 * - Explicit `Member.color` overrides always win.
 * - Auto-assignments draw from `PRIORITY_COLOR_POOL` (`sky`, `violet`, `cyan`, `orange`) first, walking from a
 *   hash of the member ID to avoid collisions.
 * - `FALLBACK_COLOR_POOL` (`emerald`, `amber`, `rose`) is only tapped once priority colors are exhausted (>4 members).
 * - Beyond 7 members, chooses the least-used color starting from the member ID's hash index.
 */
export function resolveMemberColorsMap(members: Member[]): Map<string, MemberColor> {
  const result = new Map<string, MemberColor>();
  const usage = new Map<MemberColor, number>(ALL_COLOR_POOL.map((c) => [c, 0]));

  // Pass 1: honor explicit Member.color picks first so auto-assignments never collide with manual choices
  for (const m of members) {
    if (isValidMemberColor(m.color)) {
      result.set(m.id, m.color);
      usage.set(m.color, (usage.get(m.color) ?? 0) + 1);
    }
  }

  // Pass 2: deterministic auto-assignment for members without an explicit color
  for (const m of members) {
    if (result.has(m.id)) continue;
    const h = hashMemberId(m.id || m.name || "member");
    let chosen: MemberColor | null = null;

    // 1) Try unused colors from PRIORITY_COLOR_POOL
    const priStart = h % PRIORITY_COLOR_POOL.length;
    for (let step = 0; step < PRIORITY_COLOR_POOL.length; step++) {
      const candidate = PRIORITY_COLOR_POOL[(priStart + step) % PRIORITY_COLOR_POOL.length];
      if ((usage.get(candidate) ?? 0) === 0) {
        chosen = candidate;
        break;
      }
    }

    // 2) Only when priority colors are exhausted (>4 members), try unused FALLBACK_COLOR_POOL
    if (!chosen) {
      const fbStart = h % FALLBACK_COLOR_POOL.length;
      for (let step = 0; step < FALLBACK_COLOR_POOL.length; step++) {
        const candidate = FALLBACK_COLOR_POOL[(fbStart + step) % FALLBACK_COLOR_POOL.length];
        if ((usage.get(candidate) ?? 0) === 0) {
          chosen = candidate;
          break;
        }
      }
    }

    // 3) Beyond 7 members: pick the least-used color deterministically
    if (!chosen) {
      let minUse = Infinity;
      for (const c of ALL_COLOR_POOL) {
        minUse = Math.min(minUse, usage.get(c) ?? 0);
      }
      const allStart = h % ALL_COLOR_POOL.length;
      for (let step = 0; step < ALL_COLOR_POOL.length; step++) {
        const candidate = ALL_COLOR_POOL[(allStart + step) % ALL_COLOR_POOL.length];
        if ((usage.get(candidate) ?? 0) === minUse) {
          chosen = candidate;
          break;
        }
      }
      chosen = chosen ?? ALL_COLOR_POOL[0];
    }

    result.set(m.id, chosen);
    usage.set(chosen, (usage.get(chosen) ?? 0) + 1);
  }

  return result;
}

export function resolveMemberColor(members: Member[], memberId: string | null | undefined): MemberColor | null {
  if (!memberId) return null;
  return resolveMemberColorsMap(members).get(memberId) ?? null;
}

export function getResolvedMemberColorOption(
  members: Member[],
  memberId: string | null | undefined,
): MemberColorOption | null {
  const color = resolveMemberColor(members, memberId);
  return getMemberColorOption(color);
}

/** Returns the crisp Light/Dark readable text class for a member's resolved palette color, or fallbackCls if unknown. */
export function memberNameColorClass(
  members: Member[],
  memberId: string | null | undefined,
  fallbackCls = "",
): string {
  const opt = getResolvedMemberColorOption(members, memberId);
  return opt ? opt.textCls : fallbackCls;
}

/** Returns a hex color for SVG charts using explicit or deterministic auto-assigned room color. */
export function memberChartHex(
  member: Member | undefined,
  fallbackIndex: number,
  members?: Member[],
): string {
  const opt =
    member && members
      ? getResolvedMemberColorOption(members, member.id)
      : getMemberColorOption(member?.color);
  if (opt) return opt.hex;
  return MEMBER_COLOR_OPTIONS[Math.abs(fallbackIndex) % MEMBER_COLOR_OPTIONS.length].hex;
}
