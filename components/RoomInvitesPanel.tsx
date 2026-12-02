"use client";

import { useCallback, useEffect, useState } from "react";
import {
  Check,
  Copy,
  KeyRound,
  Link2,
  Loader2,
  MessageCircle,
  Plus,
  Trash2,
} from "lucide-react";
import { tr, useLang } from "@/lib/i18n";
import {
  type CreatedInvitePayload,
  createRoomInvite,
  listRoomInvites,
  revokeRoomInvite,
} from "@/lib/roomSync";
import { buildWhatsAppDeepLink } from "@/lib/share";
import type { Member, RoomInviteRecord } from "@/lib/types";

function formatExpiry(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat("id-ID", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
  } catch {
    return iso;
  }
}

/**
 * Admin-only Private Room Invitations manager inside Pengaturan Kamar -> Penghuni.
 * Generates cryptographically secure single-use (default) invitations, supports legacy member claiming,
 * displays shareable links/codes once on creation, and allows instant revocation.
 */
export default function RoomInvitesPanel({
  roomCode,
  roomName,
  members,
  disabledInDemo = false,
}: {
  roomCode: string;
  roomName: string;
  members: Member[];
  disabledInDemo?: boolean;
}) {
  const lang = useLang();
  const [invites, setInvites] = useState<RoomInviteRecord[]>([]);
  const [loading, setLoading] = useState(!disabledInDemo);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [label, setLabel] = useState("");
  const [expiresHours, setExpiresHours] = useState(72);
  const [maxUses, setMaxUses] = useState(1);
  const [claimMemberId, setClaimMemberId] = useState<string>("");
  const [creating, setCreating] = useState(false);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [latestCreated, setLatestCreated] = useState<CreatedInvitePayload | null>(null);
  const [copiedKind, setCopiedKind] = useState<"link" | "code" | null>(null);
  const [err, setErr] = useState("");

  const demoDisabledTip = tr(
    lang,
    "Fitur undang anggota dinonaktifkan pada Mode Demo offline",
    "Member invitations are disabled in offline Demo Mode",
  );

  // Unclaimed legacy members (existing member entries without an authenticated userId yet)
  const unclaimedLegacy = members.filter((m) => !m.userId);

  const loadInvites = useCallback(async () => {
    if (disabledInDemo) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const list = await listRoomInvites(roomCode);
      setInvites(list);
      setNowMs(Date.now());
    } finally {
      setLoading(false);
    }
  }, [roomCode, disabledInDemo]);

  useEffect(() => {
    if (disabledInDemo) return;
    let cancelled = false;
    void listRoomInvites(roomCode).then((list) => {
      if (cancelled) return;
      setInvites(list);
      setNowMs(Date.now());
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [roomCode, disabledInDemo]);

  async function handleCreateInvite(e: React.FormEvent) {
    e.preventDefault();
    if (disabledInDemo || creating) return;
    setCreating(true);
    setErr("");
    try {
      const res = await createRoomInvite(roomCode, {
        expiresHours,
        maxUses: claimMemberId ? 1 : maxUses,
        label: label.trim(),
        claimMemberId: claimMemberId || null,
      });
      if (!res.ok || !res.invite) {
        setErr(res.error ?? tr(lang, "Gagal membuat undangan.", "Could not create invitation."));
        return;
      }
      setLatestCreated(res.invite);
      setLabel("");
      setClaimMemberId("");
      await loadInvites();
    } finally {
      setCreating(false);
    }
  }

  async function handleRevoke(inviteId: string) {
    setRevokingId(inviteId);
    setErr("");
    try {
      const res = await revokeRoomInvite(inviteId);
      if (!res.ok) {
        setErr(res.error ?? tr(lang, "Gagal mencabut undangan.", "Could not revoke invitation."));
        return;
      }
      if (latestCreated?.id === inviteId) setLatestCreated(null);
      await loadInvites();
    } finally {
      setRevokingId(null);
    }
  }

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const latestLink = latestCreated ? `${origin}/?invite=${encodeURIComponent(latestCreated.token)}` : "";
  const latestWaHref = latestCreated
    ? buildWhatsAppDeepLink(
        tr(
          lang,
          `Undangan Sekamar untuk bergabung ke kamar *${roomName || roomCode}*:\n${latestLink}\n\nAtau masukkan kode: ${latestCreated.token}`,
          `You are invited to join *${roomName || roomCode}* on Sekamar:\n${latestLink}\n\nOr enter code: ${latestCreated.token}`,
        ),
      )
    : "";

  async function copyText(kind: "link" | "code", value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKind(kind);
      window.setTimeout(() => setCopiedKind(null), 2000);
    } catch {
      // clipboard unavailable
    }
  }

  return (
    <div className="mt-6 rounded-2xl border border-line bg-surface2/50 p-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-fg">
            <KeyRound size={15} className="text-accent" />
            {tr(lang, "Undangan Privat Kamar", "Private Room Invitations")}
          </h3>
          <p className="mt-0.5 text-xs text-muted">
            {tr(
              lang,
              "Buat undangan sekali pakai (terenkripsi SHA-256) untuk mengajak teman sekamar. Penerima selalu bergabung sebagai Penghuni (bukan Admin).",
              "Generate single-use invitations (SHA-256 hashed) to invite roommates. Recipients always join as Member (never Admin).",
            )}
          </p>
        </div>
      </div>

      {/* Create Invitation Form */}
      {disabledInDemo && (
        <div
          role="status"
          title={demoDisabledTip}
          className="mt-3 rounded-xl border border-amber-500/35 bg-warn-soft px-3 py-2 text-xs font-medium text-warn"
        >
          {demoDisabledTip}
        </div>
      )}

      <form
        className={`mt-3.5 flex flex-col gap-2.5 ${disabledInDemo ? "opacity-55" : ""}`}
        title={disabledInDemo ? demoDisabledTip : undefined}
        onSubmit={(e) => void handleCreateInvite(e)}
      >
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <input
            className="input py-1.5 text-xs sm:col-span-1"
            placeholder={tr(lang, "Label (misal: Untuk Satria)", "Label (e.g., For Satria)")}
            value={label}
            disabled={disabledInDemo}
            title={disabledInDemo ? demoDisabledTip : undefined}
            onChange={(e) => setLabel(e.target.value)}
          />
          <select
            className="input py-1.5 text-xs"
            value={expiresHours}
            disabled={disabledInDemo}
            title={disabledInDemo ? demoDisabledTip : undefined}
            onChange={(e) => setExpiresHours(Number(e.target.value))}
            aria-label={tr(lang, "Masa berlaku undangan", "Invitation expiration")}
          >
            <option value={24}>{tr(lang, "Berlaku 24 jam", "Expires in 24h")}</option>
            <option value={72}>{tr(lang, "Berlaku 3 hari", "Expires in 3 days")}</option>
            <option value={168}>{tr(lang, "Berlaku 7 hari", "Expires in 7 days")}</option>
          </select>
          <select
            className="input py-1.5 text-xs"
            value={claimMemberId ? 1 : maxUses}
            disabled={disabledInDemo || Boolean(claimMemberId)}
            title={disabledInDemo ? demoDisabledTip : undefined}
            onChange={(e) => setMaxUses(Number(e.target.value))}
            aria-label={tr(lang, "Batas pemakaian", "Max uses")}
          >
            <option value={1}>{tr(lang, "Sekali pakai (1 orang)", "Single-use (1 person)")}</option>
            <option value={3}>{tr(lang, "Hingga 3 orang", "Up to 3 people")}</option>
            <option value={5}>{tr(lang, "Hingga 5 orang", "Up to 5 people")}</option>
          </select>
        </div>

        {unclaimedLegacy.length > 0 && !disabledInDemo && (
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="claim-legacy" className="text-[11.5px] text-muted">
              {tr(lang, "Kaitkan profil lama (opsional):", "Link legacy member (optional):")}
            </label>
            <select
              id="claim-legacy"
              className="input w-auto py-1 text-xs"
              value={claimMemberId}
              onChange={(e) => setClaimMemberId(e.target.value)}
            >
              <option value="">{tr(lang, "Anggota baru", "New member")}</option>
              {unclaimedLegacy.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({tr(lang, "belum tertaut akun", "unclaimed")})
                </option>
              ))}
            </select>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={disabledInDemo || creating}
            title={disabledInDemo ? demoDisabledTip : undefined}
          >
            {creating ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
            {tr(lang, "Buat Undangan Privat", "Generate Private Invite")}
          </button>
          {disabledInDemo && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              disabled
              title={demoDisabledTip}
            >
              <Link2 size={13} />
              {tr(lang, "Salin Tautan", "Copy Link")}
            </button>
          )}
        </div>
      </form>

      {err && <p className="mt-2.5 text-xs text-bad">{err}</p>}

      {/* Newly Created Token Banner (shown once because only SHA-256 hash is stored in DB) */}
      {latestCreated && (
        <div className="mt-3.5 rounded-xl border border-[var(--accent)]/35 bg-accent-soft/50 p-3">
          <p className="text-xs font-semibold text-fg">
            {tr(
              lang,
              "Undangan berhasil dibuat — salin sekarang (kode hanya tampil sekali):",
              "Invitation created — copy now (token is only displayed once):",
            )}
          </p>
          <p className="rp mt-1.5 break-all rounded-lg bg-surface px-2.5 py-1.5 text-xs text-fg ring-1 ring-inset ring-[var(--line)]">
            {latestLink}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              className="btn btn-primary btn-sm h-7 px-2.5 text-xs"
              onClick={() => void copyText("link", latestLink)}
            >
              {copiedKind === "link" ? <Check size={12} /> : <Link2 size={12} />}
              {copiedKind === "link"
                ? tr(lang, "Tautan tersalin", "Link copied")
                : tr(lang, "Salin Tautan", "Copy Link")}
            </button>
            <button
              type="button"
              className="btn btn-secondary btn-sm h-7 px-2.5 text-xs"
              onClick={() => void copyText("code", latestCreated.token)}
            >
              {copiedKind === "code" ? <Check size={12} /> : <Copy size={12} />}
              {copiedKind === "code"
                ? tr(lang, "Kode tersalin", "Code copied")
                : tr(lang, "Salin Kode", "Copy Code")}
            </button>
            <a
              href={latestWaHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-7 items-center gap-1.5 rounded-full border border-emerald-600/30 bg-emerald-50 px-2.5 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-100 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-400 dark:hover:bg-emerald-500/20"
            >
              <MessageCircle size={12} />
              WhatsApp
            </a>
          </div>
        </div>
      )}

      {/* Existing Invitations List */}
      <div className="mt-4 border-t border-line pt-3">
        <p className="mb-2 text-xs font-medium text-muted">
          {tr(lang, "Riwayat Undangan", "Invitations")} ({invites.length})
        </p>
        {loading ? (
          <p className="flex items-center gap-1.5 text-xs text-subtle">
            <Loader2 size={12} className="animate-spin" />
            {tr(lang, "Memuat undangan...", "Loading invitations...")}
          </p>
        ) : invites.length === 0 ? (
          <p className="text-xs text-subtle">
            {tr(lang, "Belum ada undangan yang dibuat.", "No invitations created yet.")}
          </p>
        ) : (
          <ul className="divide-y divide-[var(--line)]">
            {invites.map((inv) => {
              const expired = new Date(inv.expiresAt).getTime() <= nowMs;
              const exhausted = inv.usedCount >= inv.maxUses;
              const revoked = Boolean(inv.revokedAt);
              const active = !expired && !exhausted && !revoked;
              const statusLabel = revoked
                ? tr(lang, "Dicabut", "Revoked")
                : exhausted
                  ? tr(lang, "Terpakai", "Used")
                  : expired
                    ? tr(lang, "Kedaluwarsa", "Expired")
                    : tr(lang, "Aktif", "Active");
              const statusCls = active
                ? "bg-ok-soft text-ok"
                : revoked
                  ? "bg-bad-soft text-bad"
                  : "bg-surface text-subtle";
              return (
                <li key={inv.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-medium text-fg">
                        {inv.label || tr(lang, "Undangan Privat", "Private Invite")}
                      </span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${statusCls}`}>
                        {statusLabel}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[11px] text-subtle">
                      {inv.usedCount}/{inv.maxUses} {tr(lang, "terpakai", "used")} ·{" "}
                      {tr(lang, "Berakhir", "Expires")} {formatExpiry(inv.expiresAt)}
                    </p>
                  </div>
                  {active && (
                    <button
                      type="button"
                      disabled={revokingId === inv.id}
                      onClick={() => void handleRevoke(inv.id)}
                      className="btn btn-ghost btn-sm h-7 px-2 text-xs text-bad hover:bg-bad-soft"
                    >
                      {revokingId === inv.id ? <Loader2 size={12} className="animate-spin" /> : <Trash2 size={12} />}
                      {tr(lang, "Cabut", "Revoke")}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
