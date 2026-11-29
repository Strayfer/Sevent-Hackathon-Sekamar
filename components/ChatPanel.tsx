"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  CalendarClock,
  Check,
  CheckCircle2,
  CircleAlert,
  Copy,
  History,
  Image as ImageIcon,
  ListChecks,
  Loader2,
  MessageCircle,
  Mic,
  MicOff,
  Paperclip,
  RotateCcw,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { ChoreIcon, IconBadge, Logo } from "./ui";
import ChatCardView, { ChoreActionButtons } from "./ChatCards";
import { ProofLightbox, formatProofTimestamp, verifyReceiptWithApi } from "./ProofUI";
import RichText, { plainTextFromMarkdown } from "./RichText";
import {
  getA11yServerSnapshot,
  getA11ySnapshot,
  isSpeechSynthesisSupported,
  speakIndonesian,
  stopSpeaking,
  subscribeA11y,
} from "@/lib/a11y";
import { buildLiveSitrep } from "@/lib/actions";
import { formatRp } from "@/lib/format";
import { getOffsetDays, setOffsetDays } from "@/lib/clock";
import { tr, useLang } from "@/lib/i18n";
import { compressReceiptImage, proofMeta } from "@/lib/image";
import { memberNameColorClass } from "@/lib/memberColors";
import {
  choreCostLabel,
  choreModeLabel,
  choreModeShortLabel,
  choreStatusLabel,
  formatShortIndoDate,
  getLocalDateStr,
  isIntervalTaskDue,
} from "@/lib/rotation";
import { buildWhatsAppDeepLink, formatDailyBriefingWhatsApp, formatTaskReminderWhatsApp } from "@/lib/share";
import type { AppState, ProofMeta, VerifyReceiptResult } from "@/lib/types";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}
interface SpeechRecognitionResultLike {
  0: SpeechRecognitionAlternativeLike;
}
interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}
interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
  start: () => void;
  stop: () => void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionInstance;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const emptySub = () => () => {};

const QUICK_REPLIES_ID: { label: string; icon: React.ReactNode }[] = [
  { label: "Giliran hari ini", icon: <ListChecks size={13} /> },
  { label: "Sejarah bulan ini", icon: <History size={13} /> },
];
const QUICK_REPLIES_EN: { label: string; icon: React.ReactNode }[] = [
  { label: "Today's turns", icon: <ListChecks size={13} /> },
  { label: "Monthly history", icon: <History size={13} /> },
];

export default function ChatPanel({
  state,
  activeMemberId,
  memberRole = "member",
  demoOffsetDays = 0,
  focusClockSignal = 0,
  now,
  thinking,
  readOnly = false,
  onSend,
  onOpenCalendar,
  onOpenSettings,
}: {
  state: AppState;
  activeMemberId: string | null;
  memberRole?: "admin" | "member";
  demoOffsetDays?: number;
  focusClockSignal?: number;
  now: number;
  thinking: boolean;
  readOnly?: boolean;
  onSend: (
    text: string,
    receipt: ProofMeta | null,
    proofImage: string | null,
    ocrResult: VerifyReceiptResult | null,
  ) => Promise<boolean>;
  onOpenCalendar: () => void;
  onOpenSettings: () => void;
}) {
  const lang = useLang();
  const quickReplies = lang === "en" ? QUICK_REPLIES_EN : QUICK_REPLIES_ID;
  const [text, setText] = useState("");
  const [receipt, setReceipt] = useState<ProofMeta | null>(null);
  const [proofImage, setProofImage] = useState<string | null>(null);
  const [ocrResult, setOcrResult] = useState<VerifyReceiptResult | null>(null);
  const [attaching, setAttaching] = useState(false);
  const [verifyingReceipt, setVerifyingReceipt] = useState(false);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const [clockHighlight, setClockHighlight] = useState(false);
  const [lightbox, setLightbox] = useState<{
    src: string;
    title: string;
    uploaderName?: string;
    timestamp?: string;
    aiStatus?: string;
  } | null>(null);

  const a11y = useSyncExternalStore(subscribeA11y, getA11ySnapshot, getA11yServerSnapshot);
  const ttsSupported = useSyncExternalStore(emptySub, isSpeechSynthesisSupported, () => false);
  const sttSupported = useSyncExternalStore(emptySub, () => getSpeechRecognitionCtor() !== null, () => false);

  const fileRef = useRef<HTMLInputElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const recRef = useRef<SpeechRecognitionInstance | null>(null);
  const demoClockBarRef = useRef<HTMLDivElement>(null);
  const demoClockFirstBtnRef = useRef<HTMLButtonElement>(null);
  const lastSeenIdRef = useRef<string | null>(state.chatMessages[state.chatMessages.length - 1]?.id ?? null);

  useEffect(() => {
    if (focusClockSignal <= 0) return;
    demoClockBarRef.current?.scrollIntoView({ behavior: a11y.reduceMotion ? "auto" : "smooth", block: "nearest" });
    demoClockFirstBtnRef.current?.focus({ preventScroll: true });
    const startId = window.setTimeout(() => setClockHighlight(true), 0);
    const stopId = window.setTimeout(() => setClockHighlight(false), 1800);
    return () => {
      window.clearTimeout(startId);
      window.clearTimeout(stopId);
    };
  }, [focusClockSignal, a11y.reduceMotion]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && (state.chatMessages.length > 0 || thinking)) {
      el.scrollTo({ top: el.scrollHeight, behavior: a11y.reduceMotion ? "auto" : "smooth" });
    }
  }, [state.chatMessages.length, thinking, a11y.reduceMotion]);

  // Auto-speak newly arriving assistant messages when autoSpeak is enabled
  useEffect(() => {
    const last = state.chatMessages[state.chatMessages.length - 1];
    if (!last || last.id === lastSeenIdRef.current) return;
    lastSeenIdRef.current = last.id;
    if (a11y.autoSpeak && ttsSupported && last.senderType === "assistant" && last.content) {
      speakIndonesian(plainTextFromMarkdown(last.content), () =>
        setSpeakingId((cur) => (cur === last.id ? null : cur)),
      );
    }
  }, [state.chatMessages, a11y.autoSpeak, ttsSupported]);

  useEffect(() => {
    return () => {
      recRef.current?.stop();
      stopSpeaking();
    };
  }, []);

  function toggleSpeak(id: string, content: string) {
    if (speakingId === id) {
      stopSpeaking();
      setSpeakingId(null);
      return;
    }
    setSpeakingId(id);
    const ok = speakIndonesian(plainTextFromMarkdown(content), () =>
      setSpeakingId((cur) => (cur === id ? null : cur)),
    );
    if (!ok) setSpeakingId(null);
  }

  async function copyReply(id: string, content: string) {
    try {
      await navigator.clipboard.writeText(plainTextFromMarkdown(content));
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1800);
    } catch {
      // clipboard unavailable
    }
  }

  function toggleMic() {
    if (listening) {
      recRef.current?.stop();
      setListening(false);
      return;
    }
    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) return;
    try {
      const rec = new Ctor();
      rec.lang = "id-ID";
      rec.interimResults = true;
      rec.continuous = false;
      rec.onresult = (e) => {
        let transcript = "";
        for (let i = 0; i < e.results.length; i++) {
          transcript += e.results[i][0].transcript;
        }
        setText(transcript.trim());
      };
      rec.onend = () => setListening(false);
      rec.onerror = () => setListening(false);
      recRef.current = rec;
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
    }
  }

  async function submit(value: string) {
    if (readOnly) return;
    const v = value.trim();
    if ((!v && !proofImage) || thinking || verifyingReceipt) return;
    if (listening) {
      recRef.current?.stop();
      setListening(false);
    }
    const currentReceipt = receipt;
    const currentProof = proofImage;
    const currentOcr = ocrResult;
    setText("");
    const usedReceipt = await onSend(v, currentReceipt, currentProof, currentOcr);
    if (usedReceipt) {
      setReceipt(null);
      setProofImage(null);
      setOcrResult(null);
    }
  }

  async function attach(file: File) {
    setAttaching(true);
    setOcrResult(null);
    try {
      const [meta, compressed] = await Promise.all([proofMeta(file), compressReceiptImage(file)]);
      setReceipt(meta);
      setProofImage(compressed);
      setAttaching(false);

      setVerifyingReceipt(true);
      const ocr = await verifyReceiptWithApi(compressed);
      setOcrResult(ocr);
    } catch {
      window.alert("Foto tidak bisa dibaca. Coba pilih gambar lain.");
    } finally {
      setAttaching(false);
      setVerifyingReceipt(false);
    }
  }

  function clearAttachment() {
    setReceipt(null);
    setProofImage(null);
    setOcrResult(null);
  }

  const nowDate = new Date(now);
  const todayStr = getLocalDateStr(nowDate);
  const sitrep = buildLiveSitrep(state, activeMemberId, nowDate, lang);
  const sitrepSpeaking = speakingId === "__sitrep__";
  const sitrepCopied = copiedId === "__sitrep__";
  const appOrigin = typeof window !== "undefined" ? window.location.origin : "";
  const sitrepWaHref = buildWhatsAppDeepLink(formatDailyBriefingWhatsApp(state, now, appOrigin));

  const sitrepKey = `${activeMemberId ?? "anon"}-${todayStr}`;
  const roommatesSummaryText = sitrep.roommateTurns
    .map(
      (grp) =>
        `${grp.member.name}: ${grp.tasks
          .map((t) => `${t.chore.name} (${t.statusText})`)
          .join(", ")}`,
    )
    .join(". ");

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-transparent">
      {/* Unified Shared Chat Stream with Ephemeral Two-Salvo Live Opening Sitrep at the top */}
      <div
        ref={scrollRef}
        aria-live="polite"
        aria-relevant="additions"
        className="fade-y min-h-0 flex-1 overflow-y-auto overflow-x-hidden bg-transparent px-4 py-6 sm:px-6"
      >
        <div className="mx-auto flex w-full max-w-[680px] flex-col gap-5 pb-4">
          {/* SALVO 1: Personalized viewer turns & actions (ephemeral, keyed by activeMemberId + demo date) */}
          <article key={`sitrep-personal-${sitrepKey}`} className="animate-rise flex items-start gap-3">
            <div className="mt-1 shrink-0" aria-hidden="true">
              <Logo size={32} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="card rounded-2xl p-4 sm:p-5">
                <RichText text={sitrep.greetingText} members={state.members} />

                {sitrep.myTasks.length > 0 && (
                  <ul className="mt-3 divide-y divide-[var(--line)] border-t border-line pt-1">
                    {sitrep.myTasks.map((c) => {
                      const hasCost = (c.cost ?? 0) > 0;
                      const intervalDue = c.mode === "interval" && isIntervalTaskDue(c, todayStr);
                      return (
                        <li
                          key={c.id}
                          className="flex flex-wrap items-center justify-between gap-2.5 py-2.5 last:pb-0"
                        >
                          <div className="flex min-w-0 flex-1 basis-44 items-center gap-2.5">
                            <IconBadge size="sm" tone="sage">
                              <ChoreIcon name={c.name} size={14} />
                            </IconBadge>
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <p className="truncate text-[14px] font-medium text-fg">{c.name}</p>
                                {hasCost && (
                                  <span className="rp text-[12px] font-medium text-accent">{choreCostLabel(c)}</span>
                                )}
                              </div>
                              <p className="truncate text-[12px] text-muted">
                                {choreModeLabel(c)}
                                {c.mode === "shift" && (
                                  <span className="text-subtle"> · {choreStatusLabel(c, state.members, nowDate)}</span>
                                )}
                                {c.mode === "interval" && (
                                  <span className={intervalDue ? " font-medium text-warn" : " text-subtle"}>
                                    {" "}
                                    · {choreStatusLabel(c, state.members, nowDate)}
                                  </span>
                                )}
                              </p>
                            </div>
                          </div>
                          {!readOnly && (
                            <ChoreActionButtons
                              chore={c}
                              state={state}
                              activeMemberId={activeMemberId}
                              memberRole={memberRole}
                              readOnly={readOnly}
                              nowDate={nowDate}
                            />
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}

                <div className="mt-3.5 flex flex-wrap gap-2 border-t border-line pt-3">
                  {!readOnly &&
                    quickReplies.map((q) => (
                      <button
                        key={q.label}
                        type="button"
                        disabled={thinking}
                        className="btn btn-secondary btn-sm h-8 rounded-full px-3 text-[12.5px]"
                        onClick={() => void submit(q.label)}
                      >
                        {q.icon}
                        {q.label}
                      </button>
                    ))}
                  {state.chores.length > 0 && (
                    <a
                      href={sitrepWaHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={tr(
                        lang,
                        "Kirim ringkasan jadwal kamar hari ini ke grup WhatsApp",
                        "Share today's room schedule summary to WhatsApp",
                      )}
                      className="inline-flex h-8 items-center gap-1.5 rounded-full border border-emerald-600/30 bg-emerald-50 px-3 text-[12.5px] font-medium text-emerald-700 transition-colors hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-400 dark:hover:bg-emerald-500/20"
                    >
                      <MessageCircle size={13} />
                      {tr(lang, "Ingatkan lewat WA", "Remind via WA")}
                    </a>
                  )}
                </div>
              </div>

              <div className="mt-1.5 flex items-center gap-0.5 pl-1">
                {ttsSupported && (
                  <button
                    type="button"
                    className={`rounded-full p-1.5 transition-colors hover:bg-surface2 ${
                      sitrepSpeaking ? "text-accent" : "text-subtle hover:text-fg"
                    }`}
                    onClick={() => toggleSpeak("__sitrep__", sitrep.greetingText)}
                    aria-label={sitrepSpeaking ? "Hentikan suara" : "Bacakan ringkasan"}
                    title={sitrepSpeaking ? "Hentikan suara" : "Bacakan"}
                  >
                    {sitrepSpeaking ? <VolumeX size={14} /> : <Volume2 size={14} />}
                  </button>
                )}
                <button
                  type="button"
                  className="rounded-full p-1.5 text-subtle transition-colors hover:bg-surface2 hover:text-fg"
                  onClick={() => void copyReply("__sitrep__", sitrep.greetingText)}
                  aria-label={sitrepCopied ? "Tersalin" : "Salin ringkasan"}
                  title={sitrepCopied ? "Tersalin" : "Salin"}
                >
                  {sitrepCopied ? <Check size={14} className="text-ok" /> : <Copy size={14} />}
                </button>
              </div>
            </div>
          </article>

          {/* SALVO 2: Other roommates' assignments today (ephemeral, skipped cleanly if nobody else has anything today) */}
          {sitrep.roommateTurns.length > 0 && (
            <article key={`sitrep-roommates-${sitrepKey}`} className="animate-rise flex items-start gap-3">
              <div className="mt-1 shrink-0" aria-hidden="true">
                <Logo size={32} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="card rounded-2xl p-4 sm:p-5">
                  <h3 className="text-[14px] font-semibold text-fg">
                    {tr(lang, "Giliran teman sekamar hari ini", "Roommates' turns today")}
                  </h3>

                  <div className="mt-3 flex flex-col gap-3.5 border-t border-line pt-3">
                    {sitrep.roommateTurns.map(({ member, tasks }) => {
                      const memberCls = memberNameColorClass(state.members, member.id, "text-fg");
                      return (
                        <div key={member.id} className="flex flex-col gap-1.5">
                          <p className={`text-[13px] font-semibold ${memberCls}`}>{member.name}</p>
                          <ul className="divide-y divide-[var(--line)] rounded-xl border border-line bg-surface2/55 px-3">
                            {tasks.map((t) => {
                              const hasCost = (t.chore.cost ?? 0) > 0;
                              const waMsg = formatTaskReminderWhatsApp({
                                roomName: state.room.name || "Sekamar",
                                assigneeName: member.name,
                                taskTitle: t.chore.name,
                                amount: t.chore.cost ?? 0,
                                dueStatus: t.waDueStatus,
                                origin: appOrigin,
                              });
                              const waHref = buildWhatsAppDeepLink(waMsg);
                              return (
                                <li
                                  key={t.chore.id}
                                  className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-[12.5px] first:pt-2.5 last:pb-2.5"
                                >
                                  <div className="min-w-0 flex-1 basis-48">
                                    <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-prose">
                                      <span className="font-medium text-fg">{t.chore.name}</span>
                                      <span className="text-subtle">·</span>
                                      <span className="text-muted">{choreModeShortLabel(t.chore.mode)}</span>
                                      <span className="text-subtle">·</span>
                                      {t.isIntervalDue ? (
                                        <span className="rounded px-1.5 py-px text-[11.5px] font-semibold text-amber-800 bg-amber-500/15 dark:text-amber-300 dark:bg-amber-500/18">
                                          {t.statusText}
                                        </span>
                                      ) : (
                                        <span className="font-medium text-sky-700 dark:text-sky-300">
                                          {t.statusText}
                                        </span>
                                      )}
                                      {hasCost && (
                                        <>
                                          <span className="text-subtle">·</span>
                                          <span className="rp font-semibold text-accent">
                                            {choreCostLabel(t.chore)}
                                          </span>
                                        </>
                                      )}
                                    </p>
                                  </div>
                                  <a
                                    href={waHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title={tr(
                                      lang,
                                      `Kirim pengingat ${t.chore.name} ke ${member.name} via WhatsApp`,
                                      `Send ${t.chore.name} reminder to ${member.name} via WhatsApp`,
                                    )}
                                    aria-label={`Ingatkan WA ${member.name} untuk ${t.chore.name}`}
                                    className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full border border-emerald-600/30 bg-emerald-50 px-2.5 text-[11.5px] font-medium text-emerald-700 transition-colors hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-400 dark:hover:bg-emerald-500/20"
                                  >
                                    <MessageCircle size={11} />
                                    <span>{tr(lang, "Ingatkan WA", "Remind WA")}</span>
                                  </a>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="mt-1.5 flex items-center gap-0.5 pl-1">
                  {ttsSupported && roommatesSummaryText && (
                    <button
                      type="button"
                      className={`rounded-full p-1.5 transition-colors hover:bg-surface2 ${
                        speakingId === "__sitrep_roommates__" ? "text-accent" : "text-subtle hover:text-fg"
                      }`}
                      onClick={() => toggleSpeak("__sitrep_roommates__", roommatesSummaryText)}
                      aria-label={speakingId === "__sitrep_roommates__" ? "Hentikan suara" : "Bacakan giliran teman"}
                      title={speakingId === "__sitrep_roommates__" ? "Hentikan suara" : "Bacakan"}
                    >
                      {speakingId === "__sitrep_roommates__" ? <VolumeX size={14} /> : <Volume2 size={14} />}
                    </button>
                  )}
                  <button
                    type="button"
                    className="rounded-full p-1.5 text-subtle transition-colors hover:bg-surface2 hover:text-fg"
                    onClick={() => void copyReply("__sitrep_roommates__", roommatesSummaryText)}
                    aria-label={copiedId === "__sitrep_roommates__" ? "Tersalin" : "Salin giliran teman"}
                    title={copiedId === "__sitrep_roommates__" ? "Tersalin" : "Salin"}
                  >
                    {copiedId === "__sitrep_roommates__" ? (
                      <Check size={14} className="text-ok" />
                    ) : (
                      <Copy size={14} />
                    )}
                  </button>
                </div>
              </div>
            </article>
          )}

          {/* Shared Synced Room Chat Messages */}
          {state.chatMessages.map((m) => {
            if (m.senderType === "system") {
              return (
                <div key={m.id} className="animate-rise flex justify-center">
                  <p className="max-w-[90%] rounded-full border border-line bg-surface2 px-3.5 py-1.5 text-center text-[12px] text-muted">
                    {m.content}
                  </p>
                </div>
              );
            }

            if (m.senderType === "user") {
              const isOwn = !m.senderMemberId || m.senderMemberId === activeMemberId;
              const senderLabel =
                m.senderName ??
                state.members.find((x) => x.id === m.senderMemberId)?.name ??
                (isOwn ? "Kamu" : "Penghuni");
              const msgImg = m.proofImageUrl ?? m.proofImage;

              return (
                <div key={m.id} className={`animate-rise flex flex-col ${isOwn ? "items-end" : "items-start"}`}>
                  <span
                    className={`mb-1 px-1.5 text-[11px] font-medium ${memberNameColorClass(
                      state.members,
                      m.senderMemberId,
                      "text-subtle",
                    )}`}
                  >
                    {senderLabel}
                  </span>
                  <div
                    className={`max-w-[82%] rounded-[20px] px-4 py-2.5 text-[14px] font-normal leading-[1.6] ${
                      isOwn
                        ? "rounded-br-md bg-bubble-user-bg text-bubble-user-fg"
                        : "card rounded-bl-md text-prose"
                    }`}
                  >
                    {m.content && <p className="whitespace-pre-wrap break-words">{m.content}</p>}
                    {msgImg && (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setLightbox({
                              src: msgImg,
                              title: m.content || "Bukti Transaksi",
                              uploaderName: senderLabel,
                              timestamp: formatProofTimestamp(m.createdAt),
                              aiStatus: m.ocrSummary,
                            })
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface p-1 pr-2 text-[11.5px] font-medium text-accent transition-colors hover:bg-accent-soft"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={msgImg}
                            alt={`Bukti ${senderLabel}`}
                            className="h-7 w-7 rounded object-cover"
                          />
                          <ImageIcon size={11} />
                          Lihat Bukti
                        </button>
                        {m.ocrSummary && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-ok-soft px-2 py-0.5 text-[10.5px] font-medium text-ok">
                            <CheckCircle2 size={10} />
                            Terverifikasi AI
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            }

            const isSpeaking = speakingId === m.id;
            const isCopied = copiedId === m.id;
            const assistantImg = m.proofImageUrl ?? m.proofImage;

            return (
              <article key={m.id} className="animate-rise flex items-start gap-3">
                <div className="mt-1 shrink-0" aria-hidden="true">
                  <Logo size={32} />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="card rounded-2xl p-4 sm:p-5">
                    {m.content && <RichText text={m.content} members={state.members} />}
                    {assistantImg && !m.card && (
                      <div className="mt-2.5 flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setLightbox({
                              src: assistantImg,
                              title: "Bukti Transaksi",
                              timestamp: formatProofTimestamp(m.createdAt),
                              aiStatus: m.ocrSummary,
                            })
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface2 p-1 pr-2.5 text-[11.5px] font-medium text-accent transition-colors hover:bg-accent-soft"
                        >
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={assistantImg} alt="Bukti transaksi" className="h-7 w-7 rounded object-cover" />
                          <ImageIcon size={11} />
                          Lihat Bukti
                        </button>
                        {m.ocrSummary && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-ok-soft px-2 py-0.5 text-[10.5px] font-medium text-ok">
                            <CheckCircle2 size={10} />
                            Terverifikasi AI
                          </span>
                        )}
                      </div>
                    )}
                    {m.card && (
                      <ChatCardView
                        card={m.card}
                        state={state}
                        activeMemberId={activeMemberId}
                        memberRole={memberRole}
                        readOnly={readOnly}
                        now={now}
                        onOpenCalendar={onOpenCalendar}
                        onOpenSettings={onOpenSettings}
                      />
                    )}
                  </div>
                  {m.content && (
                    <div className="mt-1.5 flex items-center gap-0.5 pl-1">
                      {ttsSupported && (
                        <button
                          type="button"
                          className={`rounded-full p-1.5 transition-colors hover:bg-surface2 ${
                            isSpeaking ? "text-accent" : "text-subtle hover:text-fg"
                          }`}
                          onClick={() => toggleSpeak(m.id, m.content)}
                          aria-label={isSpeaking ? "Hentikan suara" : "Bacakan balasan"}
                          title={isSpeaking ? "Hentikan suara" : "Bacakan"}
                        >
                          {isSpeaking ? <VolumeX size={14} /> : <Volume2 size={14} />}
                        </button>
                      )}
                      <button
                        type="button"
                        className="rounded-full p-1.5 text-subtle transition-colors hover:bg-surface2 hover:text-fg"
                        onClick={() => void copyReply(m.id, m.content)}
                        aria-label={isCopied ? "Tersalin" : "Salin balasan"}
                        title={isCopied ? "Tersalin" : "Salin"}
                      >
                        {isCopied ? <Check size={14} className="text-ok" /> : <Copy size={14} />}
                      </button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}

          {/* Typing indicator while awaiting Groq */}
          {thinking && (
            <div className="animate-rise flex items-center gap-3">
              <div className="shrink-0" aria-hidden="true">
                <Logo size={32} />
              </div>
              <div className="card inline-flex items-center gap-2 rounded-2xl px-4 py-2.5 text-[13px] text-muted">
                <Loader2 size={14} className="animate-spin text-accent" />
                <span>{tr(lang, "Sekamar sedang mengetik...", "Sekamar is typing...")}</span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Floating Pill Composer (52px height, rounded-full, transparent outer wrapper) */}
      <div className="shrink-0 bg-transparent px-3 pb-[max(1rem,env(safe-area-inset-bottom))] pt-2 sm:px-6 sm:pb-6">
        <div className="mx-auto w-full max-w-[680px]">
          {proofImage && (
            <div className="card mb-2 inline-flex max-w-full items-center gap-2.5 rounded-2xl px-2.5 py-1.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={proofImage}
                alt="Pratinjau foto struk"
                className="h-9 w-9 shrink-0 rounded-lg border border-line bg-white object-cover"
              />
              <div className="min-w-0">
                <p className="truncate text-[12px] font-medium text-fg">
                  {receipt?.fileName ?? "Foto bukti terlampir"}
                </p>
                {verifyingReceipt ? (
                  <p className="flex items-center gap-1 text-[11px] text-accent">
                    <Loader2 size={11} className="animate-spin" />
                    Memeriksa struk...
                  </p>
                ) : ocrResult ? (
                  ocrResult.fallback ? (
                    <p className="text-[11px] text-muted">{ocrResult.summary}</p>
                  ) : ocrResult.isValidReceipt ? (
                    <p className="flex items-center gap-1 text-[11px] font-medium text-ok">
                      <CheckCircle2 size={11} />
                      Terverifikasi AI{ocrResult.amount ? ` · ${formatRp(ocrResult.amount)}` : ""}
                    </p>
                  ) : (
                    <p className="flex items-center gap-1 text-[11px] font-medium text-bad">
                      <CircleAlert size={11} />
                      Foto tidak terbaca sebagai struk / bukti QRIS
                    </p>
                  )
                ) : (
                  <p className="text-[11px] text-subtle">Siap dilampirkan saat mencatat pengeluaran</p>
                )}
              </div>
              <button
                type="button"
                className="ml-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface2 hover:text-fg"
                onClick={clearAttachment}
                aria-label="Hapus foto lampiran"
              >
                <X size={13} />
              </button>
            </div>
          )}
          {listening && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-full bg-accent-soft px-3.5 py-1.5 text-[12px] font-medium text-accent">
              <span>Mendengarkan suara (Bahasa Indonesia)...</span>
              <button type="button" onClick={toggleMic} className="underline">
                Selesai
              </button>
            </div>
          )}

          {!readOnly && memberRole === "admin" && (
            <div
              id="demo-clock-bar"
              ref={demoClockBarRef}
              className={`mb-2 flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-surface px-3 py-1.5 text-xs shadow-xs transition-all ${
                clockHighlight ? "border-amber-500 ring-2 ring-amber-500/40" : "border-line"
              }`}
              aria-label={tr(lang, "Kontrol Waktu Demo", "Demo Time Controls")}
            >
              <div className="flex min-w-0 items-center gap-1.5">
                <CalendarClock size={14} className="shrink-0 text-amber-500" />
                <span className="hidden font-medium text-muted sm:inline">
                  {tr(lang, "Kontrol Waktu Demo:", "Demo Time:")}
                </span>
                <span className="rp truncate font-semibold text-fg">{formatShortIndoDate(todayStr)}</span>
                {demoOffsetDays !== 0 && (
                  <span className="rp rounded-full bg-warn-soft px-2 py-0.5 text-[10.5px] font-semibold text-warn">
                    {demoOffsetDays > 0 ? `+${demoOffsetDays}` : demoOffsetDays} {tr(lang, "hari", "d")}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {([-7, -1, 1, 7] as const).map((delta, idx) => (
                  <button
                    key={delta}
                    ref={idx === 0 ? demoClockFirstBtnRef : undefined}
                    type="button"
                    onClick={() => setOffsetDays(getOffsetDays() + delta)}
                    className="btn btn-secondary btn-sm rp h-6 rounded-lg px-2 text-[11px]"
                    title={tr(lang, `Geser ${delta > 0 ? `+${delta}` : delta} hari`, `Shift ${delta} days`)}
                  >
                    {delta > 0 ? `+${delta}` : delta}
                  </button>
                ))}
                <span className="px-0.5 text-[11px] text-subtle">{tr(lang, "hari", "days")}</span>
                <button
                  type="button"
                  disabled={demoOffsetDays === 0}
                  onClick={() => setOffsetDays(0)}
                  className="btn btn-ghost btn-sm h-6 rounded-lg px-2 text-[11px] font-medium text-accent hover:bg-accent-soft disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <RotateCcw size={11} />
                  {tr(lang, "Hari Ini", "Today")}
                </button>
              </div>
            </div>
          )}

          <form
            className="card flex h-[52px] items-center gap-1.5 rounded-full px-2 transition-colors focus-within:border-[var(--input-focus)] sm:gap-2 sm:px-2.5"
            onSubmit={(e) => {
              e.preventDefault();
              void submit(text);
            }}
          >
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) void attach(f);
              }}
            />
            <button
              type="button"
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors ${
                proofImage ? "bg-accent-soft text-accent" : "text-muted hover:bg-surface2 hover:text-fg"
              } disabled:opacity-40`}
              disabled={readOnly || attaching || verifyingReceipt}
              onClick={() => fileRef.current?.click()}
              aria-label="Lampirkan foto bukti transaksi"
              title="Lampirkan foto bukti transaksi"
            >
              {attaching || verifyingReceipt ? <Loader2 size={16} className="animate-spin" /> : <Paperclip size={16} />}
            </button>

            <input
              type="text"
              disabled={readOnly}
              className="min-w-0 flex-1 bg-transparent px-1 text-[14px] font-normal text-fg placeholder:text-subtle focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
              placeholder={
                readOnly
                  ? tr(
                      lang,
                      "Mode demo hanya lihat — masuk akun untuk mulai chat",
                      "Read-only demo — sign in to chat and log activity",
                    )
                  : tr(
                      lang,
                      "Catat belanja, tanya giliran, atau cek kalender...",
                      "Log an expense, ask whose turn it is, or check the calendar...",
                    )
              }
              value={text}
              onChange={(e) => setText(e.target.value)}
              enterKeyHint="send"
              aria-label={tr(lang, "Tulis pesan untuk Asisten Sekamar", "Write a message to Sekamar Assistant")}
            />

            <button
              type="button"
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-colors ${
                listening
                  ? "bg-cta text-cta-fg"
                  : "text-muted hover:bg-surface2 hover:text-fg disabled:opacity-40"
              }`}
              onClick={toggleMic}
              disabled={readOnly || !sttSupported}
              aria-label={
                !sttSupported
                  ? "Input suara tidak didukung di browser ini"
                  : listening
                    ? "Hentikan input suara"
                    : "Mulai input suara"
              }
              title={
                !sttSupported
                  ? "Input suara tidak didukung di browser ini"
                  : listening
                    ? "Hentikan rekam suara"
                    : "Input suara (Bahasa Indonesia)"
              }
            >
              {listening ? <MicOff size={15} /> : <Mic size={15} />}
            </button>

            <button
              type="submit"
              className="btn btn-primary h-9 shrink-0 rounded-full px-3.5 text-[13px] font-medium sm:px-4"
              disabled={readOnly || (!text.trim() && !proofImage) || thinking || verifyingReceipt}
            >
              {tr(lang, "Kirim", "Send")}
            </button>
          </form>
        </div>
      </div>

      {lightbox && (
        <ProofLightbox
          src={lightbox.src}
          title={lightbox.title}
          uploaderName={lightbox.uploaderName}
          timestamp={lightbox.timestamp}
          aiStatus={lightbox.aiStatus}
          onClose={() => setLightbox(null)}
        />
      )}
    </div>
  );
}
