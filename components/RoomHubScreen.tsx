"use client";

import { useEffect, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Home,
  KeyRound,
  Loader2,
  LogOut,
  Moon,
  Pencil,
  Plus,
  ShieldCheck,
  Sun,
  Users,
  X,
} from "lucide-react";
import { Avatar, Logo } from "./ui";
import A11yMenu from "./A11yMenu";
import { extractInviteToken, stashPendingInvite, updateOwnDisplayName } from "@/lib/auth";
import { setLang, tr, useLang } from "@/lib/i18n";
import { createRoomWithAdmin, fetchRoomByCode, listMyRooms, redeemRoomInvite } from "@/lib/roomSync";
import { toggleTheme } from "@/lib/storage";
import type { AppState, RoomMembershipSummary, RoomType, UserProfile } from "@/lib/types";

const ROOM_TYPES: RoomType[] = ["Kost", "Asrama", "Kontrakan", "Apartemen"];

export default function RoomHubScreen({
  profile,
  initialInviteToken,
  toast,
  onDismissToast,
  onProfileUpdated,
  onEnterRoom,
  onSignOut,
}: {
  profile: UserProfile;
  initialInviteToken?: string | null;
  toast?: { message: string; tone?: "ok" | "warn" } | null;
  onDismissToast?: () => void;
  onProfileUpdated: (next: UserProfile) => void;
  onEnterRoom: (
    room: AppState,
    memberId: string,
    role: "admin" | "member",
    opts?: { newlyCreated?: boolean },
  ) => void;
  onSignOut: () => void;
}) {
  const lang = useLang();
  const [rooms, setRooms] = useState<RoomMembershipSummary[]>([]);
  const [loadingRooms, setLoadingRooms] = useState(true);
  const [panel, setPanel] = useState<"list" | "create" | "join">(initialInviteToken ? "join" : "list");

  // Profile inline edit
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(profile.displayName);
  const [savingName, setSavingName] = useState(false);

  // Create Room state (ONLY room name + optional description + room type — NO typing other members!)
  const [roomName, setRoomName] = useState("");
  const [roomDesc, setRoomDesc] = useState("");
  const [roomType, setRoomType] = useState<RoomType>("Kost");

  // Join Room via private invite token/link
  const [inviteInput, setInviteInput] = useState(initialInviteToken ?? "");

  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    let cancelled = false;
    void listMyRooms()
      .then((res) => {
        if (cancelled) return;
        setRooms(res.rooms);
        if (res.error) setErr(res.error);
      })
      .finally(() => {
        if (!cancelled) setLoadingRooms(false);
      });
    return () => {
      cancelled = true;
    };
  }, [profile.id]);

  async function handleSaveDisplayName(e: React.FormEvent) {
    e.preventDefault();
    setSavingName(true);
    setErr("");
    try {
      const res = await updateOwnDisplayName(profile.id, nameDraft);
      if (!res.ok) {
        setErr(res.error ?? tr(lang, "Gagal menyimpan nama.", "Could not save name."));
        return;
      }
      onProfileUpdated({ ...profile, displayName: res.displayName });
      setEditingName(false);
    } finally {
      setSavingName(false);
    }
  }

  async function handleSelectRoom(summary: RoomMembershipSummary) {
    setBusy(summary.roomCode);
    setErr("");
    try {
      const loaded = await fetchRoomByCode(summary.roomCode);
      if (!loaded) {
        setErr(tr(lang, "Kamar tidak dapat dimuat.", "Could not load room."));
        return;
      }
      onEnterRoom(loaded, summary.memberId, summary.role);
    } finally {
      setBusy(null);
    }
  }

  async function handleCreateRoom(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    if (roomName.trim().length < 2) {
      setErr(tr(lang, "Nama kamar minimal 2 karakter.", "Room name must be at least 2 characters."));
      return;
    }
    setBusy("create");
    try {
      const res = await createRoomWithAdmin(roomName, roomDesc, roomType);
      if (!res.ok || !res.state || !res.memberId) {
        setErr(res.error ?? tr(lang, "Gagal membuat kamar.", "Could not create room."));
        return;
      }
      onEnterRoom(res.state, res.memberId, "admin", { newlyCreated: true });
    } finally {
      setBusy(null);
    }
  }

  async function handleJoinRoom(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    const token = extractInviteToken(inviteInput);
    if (token.length < 8) {
      setErr(
        tr(
          lang,
          "Masukkan kode undangan atau tautan undangan yang valid dari Admin Kamar.",
          "Enter a valid invitation code or link from your Room Admin.",
        ),
      );
      return;
    }
    setBusy("join");
    try {
      const res = await redeemRoomInvite(token);
      if (!res.ok || !res.state || !res.memberId) {
        setErr(res.error ?? tr(lang, "Undangan tidak valid atau kedaluwarsa.", "Invalid or expired invitation."));
        return;
      }
      stashPendingInvite(null);
      if (typeof window !== "undefined" && window.location.search.includes("invite=")) {
        window.history.replaceState({}, "", window.location.pathname);
      }
      onEnterRoom(res.state, res.memberId, "member");
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="app-canvas relative flex min-h-dvh items-center justify-center overflow-x-hidden px-4 py-10 pb-[max(2.5rem,env(safe-area-inset-bottom))]">
      <div className="absolute right-4 top-4 flex items-center gap-2">
        <div
          className="inline-flex h-8 items-center rounded-full border border-line bg-surface p-0.5 text-[11px] font-semibold"
          role="group"
          aria-label={tr(lang, "Pilih bahasa", "Select language")}
        >
          <button
            type="button"
            aria-pressed={lang === "id"}
            onClick={() => setLang("id")}
            className={`rounded-full px-2 py-0.5 transition-colors ${
              lang === "id" ? "bg-cta text-cta-fg" : "text-muted hover:text-fg"
            }`}
          >
            ID
          </button>
          <button
            type="button"
            aria-pressed={lang === "en"}
            onClick={() => setLang("en")}
            className={`rounded-full px-2 py-0.5 transition-colors ${
              lang === "en" ? "bg-cta text-cta-fg" : "text-muted hover:text-fg"
            }`}
          >
            EN
          </button>
        </div>
        <A11yMenu />
        <button
          type="button"
          className="btn btn-secondary btn-icon btn-sm rounded-full"
          onClick={toggleTheme}
          aria-label={tr(lang, "Ganti tema", "Toggle theme")}
        >
          <Sun size={15} className="hidden dark:block" />
          <Moon size={15} className="dark:hidden" />
        </button>
      </div>

      <section className="card animate-rise w-full max-w-lg p-5 sm:p-7">
        {/* Authenticated User Header */}
        <div className="flex items-start justify-between gap-3 border-b border-line pb-4">
          <div className="flex min-w-0 items-center gap-3">
            <Logo size={40} />
            <div className="min-w-0">
              {editingName ? (
                <form className="flex items-center gap-1.5" onSubmit={(e) => void handleSaveDisplayName(e)}>
                  <input
                    className="input h-8 py-1 text-sm"
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    aria-label={tr(lang, "Nama tampilan", "Display name")}
                  />
                  <button type="submit" className="btn btn-primary btn-sm h-8 px-2.5" disabled={savingName}>
                    {savingName ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />}
                  </button>
                </form>
              ) : (
                <div className="flex items-center gap-1.5">
                  <h1 className="truncate text-[15px] font-semibold text-fg">{profile.displayName}</h1>
                  <button
                    type="button"
                    className="rounded-full p-1 text-subtle transition-colors hover:bg-surface2 hover:text-fg"
                    onClick={() => {
                      setNameDraft(profile.displayName);
                      setEditingName(true);
                    }}
                    title={tr(lang, "Ubah nama tampilan", "Edit display name")}
                    aria-label={tr(lang, "Ubah nama tampilan", "Edit display name")}
                  >
                    <Pencil size={12} />
                  </button>
                </div>
              )}
              <p className="truncate text-xs text-muted">{profile.email}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onSignOut}
            className="btn btn-ghost btn-sm shrink-0 text-xs text-muted hover:text-bad"
          >
            <LogOut size={14} />
            {tr(lang, "Keluar", "Sign Out")}
          </button>
        </div>

        {/* Action Switcher: Rooms | Create Room | Join Room */}
        <div className="mt-4 grid grid-cols-3 gap-1 rounded-xl border border-line bg-surface2 p-1" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={panel === "list"}
            onClick={() => {
              setPanel("list");
              setErr("");
            }}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition-colors ${
              panel === "list" ? "bg-cta text-cta-fg" : "text-muted hover:text-fg"
            }`}
          >
            <Home size={13} />
            {tr(lang, "Kamarku", "My Rooms")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={panel === "create"}
            onClick={() => {
              setPanel("create");
              setErr("");
            }}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition-colors ${
              panel === "create" ? "bg-cta text-cta-fg" : "text-muted hover:text-fg"
            }`}
          >
            <Plus size={13} />
            {tr(lang, "Buat Kamar", "Create Room")}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={panel === "join"}
            onClick={() => {
              setPanel("join");
              setErr("");
            }}
            className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-medium transition-colors ${
              panel === "join" ? "bg-cta text-cta-fg" : "text-muted hover:text-fg"
            }`}
          >
            <KeyRound size={13} />
            {tr(lang, "Gabung", "Join Room")}
          </button>
        </div>

        {toast && (
          <div
            role="status"
            className={`animate-rise mt-4 flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs font-medium ${
              toast.tone === "warn"
                ? "border-amber-500/30 bg-warn-soft text-warn"
                : "border-emerald-500/30 bg-ok-soft text-ok"
            }`}
          >
            <span className="flex items-center gap-2">
              {toast.tone === "warn" ? (
                <CircleAlert size={14} className="shrink-0" />
              ) : (
                <CheckCircle2 size={14} className="shrink-0" />
              )}
              <span>{toast.message}</span>
            </span>
            {onDismissToast && (
              <button
                type="button"
                onClick={onDismissToast}
                className="rounded-full p-0.5 opacity-80 transition-opacity hover:opacity-100"
                aria-label="Tutup notifikasi"
              >
                <X size={13} />
              </button>
            )}
          </div>
        )}

        {err && (
          <p className="mt-4 flex items-start gap-2 rounded-xl bg-bad-soft px-3 py-2 text-xs text-bad" role="alert">
            <CircleAlert size={14} className="mt-0.5 shrink-0" />
            <span>{err}</span>
          </p>
        )}

        {/* PANEL 1: Authorized Rooms List */}
        {panel === "list" && (
          <div className="mt-5">
            {loadingRooms ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted">
                <Loader2 size={15} className="animate-spin text-accent" />
                {tr(lang, "Memuat daftar kamarmu...", "Loading your rooms...")}
              </div>
            ) : rooms.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-line bg-surface2/50 px-4 py-7 text-center">
                <Users size={22} className="mx-auto text-subtle" />
                <p className="mt-2 text-sm font-medium text-fg">
                  {tr(lang, "Kamu belum tergabung di kamar mana pun", "You are not in any room yet")}
                </p>
                <p className="mt-1 text-xs text-muted">
                  {tr(
                    lang,
                    "Buat kamar baru sebagai Admin, atau gabung menggunakan undangan dari teman sekamarmu.",
                    "Create a new room as Admin, or join using an invitation from your roommate.",
                  )}
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => setPanel("create")}
                  >
                    <Plus size={14} />
                    {tr(lang, "Buat Kamar", "Create Room")}
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setPanel("join")}
                  >
                    <KeyRound size={14} />
                    {tr(lang, "Gabung via Undangan", "Join via Invite")}
                  </button>
                </div>
              </div>
            ) : (
              <ul className="flex max-h-72 flex-col gap-2 overflow-y-auto">
                {rooms.map((rm, idx) => (
                  <li key={rm.roomCode}>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void handleSelectRoom(rm)}
                      className="flex w-full items-center justify-between gap-3 rounded-xl border border-line bg-surface2 px-3.5 py-3 text-left transition-colors hover:border-[var(--line-strong)] hover:bg-surface"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <Avatar name={rm.roomName} index={idx} size={32} />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="truncate text-[14px] font-semibold text-fg">{rm.roomName}</p>
                            {rm.role === "admin" ? (
                              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[10.5px] font-medium text-accent">
                                <ShieldCheck size={10} />
                                Admin
                              </span>
                            ) : (
                              <span className="shrink-0 rounded-full bg-surface px-2 py-0.5 text-[10.5px] text-muted">
                                {tr(lang, "Penghuni", "Member")}
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 truncate text-xs text-muted">
                            {rm.description
                              ? rm.description
                              : `${rm.memberCount} ${tr(lang, "anggota terdaftar", "members")}`}
                          </p>
                        </div>
                      </div>
                      {busy === rm.roomCode ? (
                        <Loader2 size={15} className="shrink-0 animate-spin text-accent" />
                      ) : (
                        <ChevronRight size={15} className="shrink-0 text-subtle" />
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* PANEL 2: Create Room (ONLY Room Name + Optional Description + Type) */}
        {panel === "create" && (
          <form className="mt-5 flex flex-col gap-3.5" onSubmit={(e) => void handleCreateRoom(e)}>
            <p className="text-xs text-muted">
              {tr(
                lang,
                "Kamu otomatis terdaftar sebagai Admin Kamar. Setelah kamar dibuat, kirim tautan undangan privat untuk mengajak teman sekamar.",
                "You will automatically be registered as Room Admin. After creating the room, generate private invitations for your roommates.",
              )}
            </p>
            <div>
              <label htmlFor="new-room-name" className="mb-1.5 block text-xs font-medium text-muted">
                {tr(lang, "Nama Kamar", "Room Name")}
              </label>
              <input
                id="new-room-name"
                className="input"
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                placeholder={tr(lang, "Contoh: Kos Melati 2B", "e.g., Room 304")}
                autoComplete="off"
              />
            </div>
            <div>
              <label htmlFor="new-room-desc" className="mb-1.5 block text-xs font-medium text-muted">
                {tr(lang, "Deskripsi Kamar", "Room Description")}{" "}
                <span className="font-normal text-subtle">{tr(lang, "(opsional)", "(optional)")}</span>
              </label>
              <input
                id="new-room-desc"
                className="input"
                value={roomDesc}
                onChange={(e) => setRoomDesc(e.target.value)}
                placeholder={tr(lang, "Contoh: Lantai 2, 4 penghuni", "e.g., 2nd floor shared apartment")}
              />
            </div>
            <div>
              <span className="mb-1.5 block text-xs font-medium text-muted">
                {tr(lang, "Tipe Hunian", "Housing Type")}
              </span>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {ROOM_TYPES.map((rt) => (
                  <button
                    key={rt}
                    type="button"
                    onClick={() => setRoomType(rt)}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                      roomType === rt
                        ? "border-[var(--accent)] bg-accent-soft text-accent"
                        : "border-line bg-surface2 text-muted hover:text-fg"
                    }`}
                  >
                    {rt}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="submit"
              className="btn btn-primary mt-1 h-10 w-full rounded-xl text-[13.5px]"
              disabled={busy !== null}
            >
              {busy === "create" && <Loader2 size={15} className="animate-spin" />}
              {busy === "create"
                ? tr(lang, "Membuat kamar...", "Creating room...")
                : tr(lang, "Buat Kamar & Masuk", "Create & Enter Room")}
            </button>
          </form>
        )}

        {/* PANEL 3: Join Room via Private Invitation */}
        {panel === "join" && (
          <form className="mt-5 flex flex-col gap-3.5" onSubmit={(e) => void handleJoinRoom(e)}>
            <p className="text-xs text-muted">
              {tr(
                lang,
                "Tempel kode atau tautan undangan privat dari Admin Kamar. Kamu akan bergabung sebagai Penghuni menggunakan akunmu saat ini.",
                "Paste a private invitation code or link from your Room Admin. You will join as a Member under your current account.",
              )}
            </p>
            <div>
              <label htmlFor="invite-code" className="mb-1.5 block text-xs font-medium text-muted">
                {tr(lang, "Kode atau Tautan Undangan", "Invitation Code or Link")}
              </label>
              <input
                id="invite-code"
                className="input rp"
                value={inviteInput}
                onChange={(e) => setInviteInput(e.target.value)}
                placeholder={tr(lang, "Tempel kode atau link ?invite=...", "Paste code or ?invite=... link")}
                autoComplete="off"
              />
            </div>
            <button
              type="submit"
              className="btn btn-primary mt-1 h-10 w-full rounded-xl text-[13.5px]"
              disabled={busy !== null}
            >
              {busy === "join" && <Loader2 size={15} className="animate-spin" />}
              {busy === "join"
                ? tr(lang, "Memverifikasi undangan...", "Validating invitation...")
                : tr(lang, "Gabung ke Kamar", "Join Room")}
            </button>
          </form>
        )}
      </section>
    </main>
  );
}
