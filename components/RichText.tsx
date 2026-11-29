"use client";

import React from "react";
import { getMemberColorOption, resolveMemberColorsMap } from "@/lib/memberColors";
import type { Member } from "@/lib/types";

export function plainTextFromMarkdown(text: string): string {
  return text.replace(/\*\*(.+?)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1");
}

// Highlight vocabulary limited to three text-only roles (zero inline pill backgrounds, zero blue underline):
// 1) Member identity -> member-color TEXT
// 2) Due / urgent    -> amber TEXT
// 3) Your-turn / ok  -> emerald TEXT
const DUE_URGENT_RE =
  /^(?:wajib unggah bukti|jatuh tempo(?:\s+hari ini)?|terlambat(?:\s+\d+\s+hari)?|\d+d\s+overdue|overdue|due\s+today|melebihi batas|over\s+budget|lewat\s+rp\s?\d+(?:[.,]\d+)*|over\s+by\s+rp\s?\d+(?:[.,]\d+)*|hari terakhir|last\s+day|belum bayar|unpaid|belum selesai|belum beres|perlu ditangani|hari ini|today|hampir penuh|almost\s+full|belum ada tugas(?:\s+yang diatur)?|no\s+tasks\s+configured(?:\s+yet)?)$/i;

const YOUR_TURN_RE =
  /^(?:giliran\s+kamu|giliranmu|your\s+turns?|tugasmu|tagihanmu|lunas|paid|aman|on\s+track|terverifikasi(?:\s+ai)?|ai\s+verified)$/i;

const RUPIAH_RE = /^-?rp\s?\d+(?:[.,]\d+)*(?:\s?(?:rb|ribu|jt|juta|k|m))?$/i;

const BASE_HIGHLIGHT_PATTERNS = [
  "\\bwajib unggah bukti\\b",
  "\\bjatuh tempo(?:\\s+hari ini)?\\b",
  "\\bterlambat(?:\\s+\\d+\\s+hari)?\\b",
  "\\b\\d+d\\s+overdue\\b",
  "\\bdue\\s+today\\b",
  "\\bmelebihi batas\\b",
  "\\bover\\s+budget\\b",
  "\\blewat\\s+rp\\s?\\d+(?:[.,]\\d+)*\\b",
  "\\bover\\s+by\\s+rp\\s?\\d+(?:[.,]\\d+)*\\b",
  "\\bhari terakhir\\b",
  "\\blast\\s+day\\b",
  "\\bbelum bayar\\b",
  "\\bunpaid\\b",
  "\\bbelum selesai\\b",
  "\\bbelum beres\\b",
  "\\bperlu ditangani\\b",
  "\\bhampir penuh\\b",
  "\\balmost\\s+full\\b",
  "\\bgiliran\\s+kamu\\b",
  "\\bgiliranmu\\b",
  "\\byour\\s+turns?\\b",
  "\\bterverifikasi(?:\\s+ai)?\\b",
  "\\bai\\s+verified\\b",
  "-?\\brp\\s?\\d+(?:[.,]\\d+)*(?:\\s?(?:rb|ribu|jt|juta|k|m))?\\b",
];

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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
      if (YOUR_TURN_RE.test(clean) || DUE_URGENT_RE.test(clean)) {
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
  memberColorMap: Map<string, string>,
): React.ReactNode {
  const trimmed = content.trim();

  // 1. Member identity -> member-color TEXT (no pill)
  const memberCls = memberColorMap.get(trimmed.toLowerCase());
  if (memberCls) {
    return (
      <strong key={key} className={`font-semibold ${memberCls}`}>
        {content}
      </strong>
    );
  }

  // 2. Due / urgent -> amber TEXT (no pill)
  if (DUE_URGENT_RE.test(trimmed)) {
    return (
      <strong key={key} className="font-semibold text-amber-700 dark:text-amber-300">
        {content}
      </strong>
    );
  }

  // 3. Your-turn / clear -> emerald TEXT (no pill)
  if (YOUR_TURN_RE.test(trimmed)) {
    return (
      <strong key={key} className="font-semibold text-emerald-700 dark:text-emerald-300">
        {content}
      </strong>
    );
  }

  // Amounts -> plain accent TEXT (no pill)
  if (RUPIAH_RE.test(trimmed)) {
    return (
      <span key={key} className="rp font-medium text-accent">
        {content}
      </span>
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
          return renderSemanticToken(piece, `${keyPrefix}-h-${idx}`, false, lookup.map);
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

    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return renderSemanticToken(part.slice(2, -2), key, true, lookup.map);
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <span key={key} className="font-medium text-fg">
          &ldquo;{part.slice(1, -1)}&rdquo;
        </span>
      );
    }
    return highlightPlainSegment(part, key, lookup);
  });
}

/**
 * Clean React renderer for 14px Sitrep & AI chat prose.
 * Highlight vocabulary is strictly text-only across three roles:
 * member identity (member color), due/urgent (amber), and your-turn (emerald).
 * No inline pill backgrounds and no blue underline.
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
    <div className="flex flex-col gap-1.5 text-[13px] font-normal leading-[1.5] tracking-normal text-prose sm:text-[14px] sm:leading-[1.6]">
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
