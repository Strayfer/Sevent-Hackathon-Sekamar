"use client";

import React from "react";
import { getMemberColorOption, resolveMemberColorsMap } from "@/lib/memberColors";
import type { Member } from "@/lib/types";

export function plainTextFromMarkdown(text: string): string {
  return text.replace(/\*\*(.+?)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1");
}

const URGENT_RE =
  /^(?:wajib unggah bukti|jatuh tempo(?:\s+hari ini)?|terlambat(?:\s+\d+\s+hari)?|melebihi batas|lewat\s+rp\s?\d+(?:[.,]\d+)*|hari terakhir|belum bayar|belum selesai|belum beres|perlu ditangani)$/i;

const PERSONAL_TURN_RE = /^(?:giliran\s+kamu|giliranmu|tugasmu|tagihanmu|kamu)$/i;

const POSITIVE_RE =
  /^(?:tidak memiliki tugas|bebas tugas|lunas|aman|terverifikasi(?:\s+ai)?)$/i;

const NO_TASK_RE = /^belum ada tugas(?:\s+yang diatur)?$/i;

const IMMINENT_DAY_RE = /^(?:hari ini|besok|lusa|hampir penuh)$/i;

const DATE_OR_COUNTER_RE =
  /^(?:sisa\s+\d+\s+hari|\d+\s+hari\s+lagi|(?:setiap|tiap)\s+\d+\s+hari|minggu ini|bulan ini|(?:giliran\s+)?pindah\s+ke\s+\S+|\d{1,2}\s+(?:jan(?:uari)?|feb(?:ruari)?|mar(?:et)?|apr(?:il)?|mei|jun(?:i)?|jul(?:i)?|agu(?:stus)?|sep(?:tember)?|okt(?:ober)?|nov(?:ember)?|des(?:ember)?)(?:\s+\d{4})?|(?:senin|selasa|rabu|kamis|jumat|sabtu|minggu))$/i;

const RUPIAH_RE = /^-?rp\s?\d+(?:[.,]\d+)*(?:\s?(?:rb|ribu|jt|juta))?$/i;

const LEADING_PUNCT_RE = /^[.,!?;:)\]}]/;

const BASE_HIGHLIGHT_PATTERNS = [
  "\\bwajib unggah bukti\\b",
  "\\bjatuh tempo(?:\\s+hari ini)?\\b",
  "\\bterlambat(?:\\s+\\d+\\s+hari)?\\b",
  "\\bmelebihi batas\\b",
  "\\blewat\\s+rp\\s?\\d+(?:[.,]\\d+)*\\b",
  "\\bhari terakhir\\b",
  "\\bbelum bayar\\b",
  "\\bbelum selesai\\b",
  "\\bbelum beres\\b",
  "\\bperlu ditangani\\b",
  "\\btidak memiliki tugas\\b",
  "\\bbelum ada tugas(?:\\s+yang diatur)?\\b",
  "\\bbebas tugas\\b",
  "\\bterverifikasi(?:\\s+ai)?\\b",
  "\\bgiliran\\s+pindah\\s+ke\\s+[A-Za-zÀ-ÿ]+\\b",
  "\\bgiliran\\s+kamu\\b",
  "\\bgiliranmu\\b",
  "\\btugasmu\\b",
  "\\btagihanmu\\b",
  "\\bhari ini\\b",
  "\\bbesok\\b",
  "\\blusa\\b",
  "\\bminggu ini\\b",
  "\\bbulan ini\\b",
  "\\bsisa\\s+\\d+\\s+hari\\b",
  "\\b\\d+\\s+hari\\s+lagi\\b",
  "\\b(?:setiap|tiap)\\s+\\d+\\s+hari\\b",
  "-?\\brp\\s?\\d+(?:[.,]\\d+)*(?:\\s?(?:rb|ribu|jt|juta))?\\b",
  "\\b\\d{1,2}\\s+(?:jan(?:uari)?|feb(?:ruari)?|mar(?:et)?|apr(?:il)?|mei|jun(?:i)?|jul(?:i)?|agu(?:stus)?|sep(?:tember)?|okt(?:ober)?|nov(?:ember)?|des(?:ember)?)(?:\\s+\\d{4})?\\b",
  "\\b(?:senin|selasa|rabu|kamis|jumat|sabtu|minggu)\\b",
  "\\bkamu\\b",
];

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function pillPadding(followedByPunct: boolean): string {
  return followedByPunct ? "pl-1 pr-[1px] py-px" : "px-1 py-px";
}

function buildMemberColorLookup(members?: Member[]): {
  map: Map<string, string>;
  regex: RegExp;
} {
  const map = new Map<string, string>();
  const coloredNames: string[] = [];

  if (members && members.length > 0) {
    const resolved = resolveMemberColorsMap(members);
    const sorted = [...members]
      .filter((m) => m.name.trim().length >= 2)
      .sort((a, b) => b.name.trim().length - a.name.trim().length);
    for (const m of sorted) {
      const clean = m.name.trim();
      // Never let a roommate name hijack semantic badges like "kamu" or "hari ini"
      if (PERSONAL_TURN_RE.test(clean) || IMMINENT_DAY_RE.test(clean) || URGENT_RE.test(clean)) {
        continue;
      }
      const opt = getMemberColorOption(resolved.get(m.id));
      if (!opt) continue;
      map.set(clean.toLowerCase(), opt.textCls);
      coloredNames.push(`\\b${escapeRegExp(clean)}\\b`);
    }
  }

  const patterns = [...BASE_HIGHLIGHT_PATTERNS, ...coloredNames];
  return {
    map,
    regex: new RegExp(`(${patterns.join("|")})`, "gi"),
  };
}

function renderSemanticToken(
  content: string,
  key: string,
  fromBold: boolean,
  followedByPunct: boolean,
  memberColorMap: Map<string, string>,
): React.ReactNode {
  const trimmed = content.trim();
  const pad = pillPadding(followedByPunct);

  // 0. Roommate with a chosen palette color -> crisp per-user color
  const memberCls = memberColorMap.get(trimmed.toLowerCase());
  if (memberCls) {
    return (
      <strong key={key} className={`font-semibold ${memberCls}`}>
        {content}
      </strong>
    );
  }

  // 1. Overdue, unpaid, proof-required, or urgent warnings -> crisp rose tint
  if (URGENT_RE.test(trimmed)) {
    return (
      <strong
        key={key}
        className={`rounded ${pad} font-semibold text-rose-700 bg-rose-500/10 dark:text-rose-300 dark:bg-rose-500/15`}
      >
        {content}
      </strong>
    );
  }

  // 2. Personal turn / "you" triggers -> bright emerald pill tint
  if (PERSONAL_TURN_RE.test(trimmed)) {
    return (
      <strong
        key={key}
        className={`rounded ${pad} font-semibold text-emerald-700 bg-emerald-500/12 dark:text-emerald-300 dark:bg-emerald-500/18`}
      >
        {content}
      </strong>
    );
  }

  // 3. Positive / clear / free-of-tasks statuses -> crisp emerald semibold
  if (POSITIVE_RE.test(trimmed)) {
    return (
      <strong key={key} className="font-semibold text-emerald-700 dark:text-emerald-300">
        {content}
      </strong>
    );
  }

  // 4. Empty schedule notice -> crisp amber semibold
  if (NO_TASK_RE.test(trimmed)) {
    return (
      <strong key={key} className="font-semibold text-amber-700 dark:text-amber-300">
        {content}
      </strong>
    );
  }

  // 5. Today / tomorrow / immediate deadlines -> bright amber pill tint
  if (IMMINENT_DAY_RE.test(trimmed)) {
    return (
      <strong
        key={key}
        className={`rounded ${pad} font-semibold text-amber-800 bg-amber-500/15 dark:text-amber-300 dark:bg-amber-500/18`}
      >
        {content}
      </strong>
    );
  }

  // 6. Dates, weekdays, relative day counters & turn handoffs -> bright cyan/sky accent
  if (DATE_OR_COUNTER_RE.test(trimmed)) {
    return (
      <strong
        key={key}
        className="font-semibold text-sky-700 underline decoration-sky-500/40 underline-offset-2 dark:text-sky-300 dark:decoration-sky-400/40"
      >
        {content}
      </strong>
    );
  }

  // 7. Rupiah figures -> tabular high-contrast badge
  if (RUPIAH_RE.test(trimmed)) {
    return (
      <strong
        key={key}
        className={`rp rounded ${pad} font-semibold text-fg bg-surface2 ring-1 ring-inset ring-[var(--line)]`}
      >
        {content}
      </strong>
    );
  }

  if (fromBold) {
    return (
      <strong key={key} className="font-semibold text-fg">
        {content}
      </strong>
    );
  }

  return <React.Fragment key={key}>{content}</React.Fragment>;
}

function highlightPlainSegment(
  segment: string,
  keyPrefix: string,
  nextSiblingStartsWithPunct: boolean,
  lookup: { map: Map<string, string>; regex: RegExp },
): React.ReactNode {
  if (!segment) return null;
  const pieces = segment.split(lookup.regex);
  if (pieces.length === 1) return <React.Fragment key={keyPrefix}>{segment}</React.Fragment>;
  return (
    <React.Fragment key={keyPrefix}>
      {pieces.map((piece, idx) => {
        if (!piece) return null;
        if (idx % 2 === 1) {
          const nextPiece = pieces[idx + 1] ?? "";
          const followedByPunct = nextPiece
            ? LEADING_PUNCT_RE.test(nextPiece)
            : nextSiblingStartsWithPunct;
          return renderSemanticToken(piece, `${keyPrefix}-h-${idx}`, false, followedByPunct, lookup.map);
        }
        return <React.Fragment key={`${keyPrefix}-t-${idx}`}>{piece}</React.Fragment>;
      })}
    </React.Fragment>
  );
}

function renderInline(
  line: string,
  lineIdx: number,
  lookup: { map: Map<string, string>; regex: RegExp },
): React.ReactNode[] {
  const regex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  const parts = line.split(regex);
  return parts.map((part, idx) => {
    const key = `${lineIdx}-${idx}`;
    const nextPart = parts[idx + 1] ?? "";
    const nextStartsWithPunct = LEADING_PUNCT_RE.test(nextPart);

    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return renderSemanticToken(part.slice(2, -2), key, true, nextStartsWithPunct, lookup.map);
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <span key={key} className="font-medium text-fg">
          &ldquo;{part.slice(1, -1)}&rdquo;
        </span>
      );
    }
    return highlightPlainSegment(part, key, nextStartsWithPunct, lookup);
  });
}

/**
 * Clean React renderer for 14px Sitrep & AI chat prose: renders semantic **bold** tokens,
 * optional per-member palette colors, and auto-highlights high-priority triggers, dates,
 * deadlines, and Rupiah amounts with crisp Light/Dark contrast and flush punctuation spacing.
 */
export default function RichText({ text, members }: { text: string; members?: Member[] }) {
  const lookup = buildMemberColorLookup(members);
  const lines = text.split("\n");
  const blocks: Array<{ kind: "p"; text: string } | { kind: "ul"; items: string[] }> = [];

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith("- ")) {
      const item = trimmed.slice(2);
      const prev = blocks[blocks.length - 1];
      if (prev && prev.kind === "ul") prev.items.push(item);
      else blocks.push({ kind: "ul", items: [item] });
    } else {
      blocks.push({ kind: "p", text: trimmed });
    }
  }

  return (
    <div className="flex flex-col gap-2 text-[13px] font-normal leading-[1.5] tracking-normal text-prose sm:text-[14px] sm:leading-[1.6]">
      {blocks.map((block, i) =>
        block.kind === "ul" ? (
          <ul key={i} className="flex flex-col gap-1.5 pl-0.5">
            {block.items.map((item, j) => (
              <li key={j} className="flex items-start gap-2.5">
                <span aria-hidden="true" className="mt-[0.65em] h-1.5 w-1.5 shrink-0 rounded-full bg-subtle" />
                <span className="min-w-0 flex-1">{renderInline(item, i * 100 + j, lookup)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p key={i} className="break-words">
            {renderInline(block.text, i * 100, lookup)}
          </p>
        ),
      )}
    </div>
  );
}
