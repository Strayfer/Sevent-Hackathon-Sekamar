"use client";

import { useState } from "react";
import {
  ArrowLeft,
  CircleAlert,
  Eye,
  EyeOff,
  FlaskConical,
  Loader2,
  Moon,
  ShieldCheck,
  Sun,
} from "lucide-react";
import { Avatar, Logo } from "./ui";
import A11yMenu from "./A11yMenu";
import { createEmptyState } from "@/lib/demo";
import { fetchRoomByCode, loadOrSeedDemoRoom, upsertRoomState } from "@/lib/roomSync";
import { getSnapshot, setLocalSession, setState, toggleTheme } from "@/lib/storage";
import { normalizeRoomCode } from "@/lib/supabase";
import type { AppState } from "@/lib/types";

type GateTab = "masuk" | "buat";

export default function EntryScreen({
  onEnterRoom,
}: {
  onEnterRoom: (room: AppState, memberId: string, opts?: { newlyCreated?: boolean }) => void;
}) {
  const [tab, setTab] = useState<GateTab>("masuk");

  // Masuk Kamar state
  const [joinName, setJoinName] = useState("");
  const [joinPass, setJoinPass] = useState("");
  const [showJoinPass, setShowJoinPass] = useState(false);
  const [verifiedRoom, setVerifiedRoom] = useState<AppState | null>(null);

  // Buat Kamar state
  const [createName, setCreateName] = useState("");
  const [createPass, setCreatePass] = useState("");
  const [showCreatePass, setShowCreatePass] = useState(false);
  const [adminName, setAdminName] = useState("");
  const [otherMembersText, setOtherMembersText] = useState("");

  const [busy, setBusy] = useState<"join" | "create" | "demo" | null>(null);
  const [err, setErr] = useState("");

  async function handleJoinSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    const code = normalizeRoomCode(joinName);
    if (!code) {
      setErr("Masukkan nama kamar terlebih dahulu.");
      return;
    }
    if (!joinPass.trim()) {
      setErr("Masukkan kata sandi kamar.");
      return;
    }

    setBusy("join");
    try {
      let room = await fetchRoomByCode(code);
      if (!room) {
        const local = getSnapshot();
        if (local && local.roomCode === code) room = local;
      }
      if (!room) {
        setErr(`Kamar "${joinName.trim()}" tidak ditemukan. Periksa ejaan atau buat kamar baru.`);
        return;
      }
      if (room.roomPassword !== joinPass) {
        setErr("Kata sandi kamar salah. Minta kata sandi terbaru ke Admin Kamar.");
        return;
      }
      setVerifiedRoom(room);
    } catch {
      setErr("Gagal terhubung ke server kamar. Coba lagi sebentar.");
    } finally {
      setBusy(null);
    }
  }

  function handlePickMember(memberId: string) {
    if (!verifiedRoom) return;
    setState(verifiedRoom, { pushRemote: false });
    setLocalSession({ roomCode: verifiedRoom.roomCode, activeMemberId: memberId });
    onEnterRoom(verifiedRoom, memberId);
  }

  async function handleCreateSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    const code = normalizeRoomCode(createName);
    if (!code) {
      setErr("Isi nama kamar terlebih dahulu.");
      return;
    }
    if (createPass.trim().length < 4) {
      setErr("Kata sandi kamar minimal 4 karakter.");
      return;
    }
    if (!adminName.trim()) {
      setErr("Isi namamu sebagai Admin Kamar.");
      return;
    }

    setBusy("create");
    try {
      const existing = await fetchRoomByCode(code);
      if (existing) {
        setErr(`Nama kamar "${createName.trim()}" sudah dipakai. Gunakan nama lain atau masuk lewat tab Masuk Kamar.`);
        return;
      }
      const others = otherMembersText
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && s.toLowerCase() !== adminName.trim().toLowerCase());
      const freshRoom = createEmptyState(createName.trim(), createPass.trim(), adminName.trim(), others);
      const res = await upsertRoomState(freshRoom);
      if (!res.ok) {
        setErr(`Gagal menyimpan kamar baru: ${res.error ?? "kesalahan server"}`);
        return;
      }
      setState(freshRoom, { pushRemote: false });
      setLocalSession({ roomCode: freshRoom.roomCode, activeMemberId: freshRoom.adminMemberId });
      onEnterRoom(freshRoom, freshRoom.adminMemberId, { newlyCreated: true });
    } catch {
      setErr("Gagal membuat kamar. Periksa koneksi internetmu.");
    } finally {
      setBusy(null);
    }
  }

  async function handleDemo() {
    setErr("");
    setBusy("demo");
    try {
      const demoRoom = await loadOrSeedDemoRoom();
      const defaultMemberId =
        demoRoom.members.find((m) => m.id === "m-kelana")?.id ??
        demoRoom.adminMemberId ??
        demoRoom.members[0]?.id ??
        "";
      setState(demoRoom, { pushRemote: false });
      setLocalSession({ roomCode: demoRoom.roomCode, activeMemberId: defaultMemberId });
      onEnterRoom(demoRoom, defaultMemberId);
    } catch {
      setErr("Gagal memuat kamar demo. Coba lagi sebentar.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <main className="app-canvas relative flex min-h-dvh items-center justify-center overflow-x-hidden px-4 py-10 pb-[max(2.5rem,env(safe-area-inset-bottom))]">
      <div className="absolute right-4 top-4 flex items-center gap-2">
        <A11yMenu />
        <button
          type="button"
          className="btn btn-secondary btn-icon btn-sm rounded-full"
          onClick={toggleTheme}
          aria-label="Ganti tema terang atau gelap"
          title="Ganti tema terang atau gelap"
        >
          <Sun size={15} className="hidden dark:block" />
          <Moon size={15} className="dark:hidden" />
        </button>
      </div>

      <section className="card animate-rise w-full max-w-md p-5 sm:p-7">
        <div className="flex flex-col items-center text-center">
          <Logo size={44} />
          <h1 className="hero-title mt-3.5">Sekamar</h1>
          <p className="mt-1.5 max-w-xs text-[13.5px] leading-[1.55] text-muted">
            Koordinator giliran tugas, bukti transaksi, dan sejarah kamar tersinkron otomatis.
          </p>
        </div>

        {/* Step 2 of Masuk Kamar: Pilih Namamu */}
        {verifiedRoom ? (
          <div className="mt-6">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <p className="text-[14px] font-semibold text-fg">Pilih Namamu</p>
                <p className="text-xs text-muted">{verifiedRoom.room.name}</p>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setVerifiedRoom(null);
                  setErr("");
                }}
              >
                <ArrowLeft size={14} />
                Kembali
              </button>
            </div>

            {verifiedRoom.members.length === 0 ? (
              <p className="rounded-xl border border-line bg-surface2 px-3.5 py-4 text-center text-xs text-muted">
                Belum ada penghuni terdaftar di kamar ini.
              </p>
            ) : (
              <ul className="flex max-h-64 flex-col gap-2 overflow-y-auto">
                {verifiedRoom.members.map((m, idx) => {
                  const isAdm = m.id === verifiedRoom.adminMemberId;
                  return (
                    <li key={m.id}>
                      <button
                        type="button"
                        onClick={() => handlePickMember(m.id)}
                        className="flex w-full items-center justify-between gap-3 rounded-xl border border-line bg-surface2 px-3.5 py-2.5 text-left transition-colors hover:border-[var(--line-strong)] hover:bg-surface"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Avatar name={m.name} index={idx} size={28} />
                          <span className="truncate text-[14px] font-medium text-fg">{m.name}</span>
                        </div>
                        {isAdm ? (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent">
                            <ShieldCheck size={11} />
                            Admin
                          </span>
                        ) : (
                          <span className="shrink-0 text-[11.5px] text-subtle">Penghuni</span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : (
          <>
            {/* Tabs: Masuk Kamar | Buat Kamar */}
            <div
              className="mt-6 grid grid-cols-2 gap-1 rounded-xl border border-line bg-surface2 p-1"
              role="tablist"
              aria-label="Akses Kamar"
            >
              <button
                type="button"
                role="tab"
                aria-selected={tab === "masuk"}
                onClick={() => {
                  setTab("masuk");
                  setErr("");
                }}
                className={`rounded-lg py-2 text-[13px] font-medium transition-colors ${
                  tab === "masuk" ? "bg-cta text-cta-fg" : "text-muted hover:text-fg"
                }`}
              >
                Masuk Kamar
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "buat"}
                onClick={() => {
                  setTab("buat");
                  setErr("");
                }}
                className={`rounded-lg py-2 text-[13px] font-medium transition-colors ${
                  tab === "buat" ? "bg-cta text-cta-fg" : "text-muted hover:text-fg"
                }`}
              >
                Buat Kamar
              </button>
            </div>

            {tab === "masuk" ? (
              <form className="mt-5 flex flex-col gap-3.5" onSubmit={(e) => void handleJoinSubmit(e)}>
                <div>
                  <label htmlFor="join-name" className="mb-1.5 block text-xs font-medium text-muted">
                    Nama Kamar
                  </label>
                  <input
                    id="join-name"
                    className="input"
                    value={joinName}
                    onChange={(e) => setJoinName(e.target.value)}
                    placeholder="Contoh: Kos Melati 2B"
                    autoComplete="off"
                  />
                </div>
                <div>
                  <label htmlFor="join-pass" className="mb-1.5 block text-xs font-medium text-muted">
                    Kata Sandi Kamar
                  </label>
                  <div className="input-group">
                    <input
                      id="join-pass"
                      type={showJoinPass ? "text" : "password"}
                      className="input-bare"
                      value={joinPass}
                      onChange={(e) => setJoinPass(e.target.value)}
                      placeholder="Masukkan kata sandi"
                    />
                    <button
                      type="button"
                      className="shrink-0 text-subtle hover:text-fg"
                      onClick={() => setShowJoinPass((v) => !v)}
                      aria-label={showJoinPass ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
                    >
                      {showJoinPass ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>

                {err && (
                  <p className="flex items-start gap-2 text-xs text-bad" role="alert">
                    <CircleAlert size={14} className="mt-0.5 shrink-0" />
                    <span>{err}</span>
                  </p>
                )}

                <button
                  type="submit"
                  className="btn btn-primary mt-1 h-10 w-full rounded-xl text-[13.5px]"
                  disabled={busy !== null}
                >
                  {busy === "join" && <Loader2 size={15} className="animate-spin" />}
                  {busy === "join" ? "Memeriksa kamar..." : "Masuk Kamar"}
                </button>
              </form>
            ) : (
              <form className="mt-5 flex flex-col gap-3.5" onSubmit={(e) => void handleCreateSubmit(e)}>
                <div>
                  <label htmlFor="create-name" className="mb-1.5 block text-xs font-medium text-muted">
                    Nama Kamar
                  </label>
                  <input
                    id="create-name"
                    className="input"
                    value={createName}
                    onChange={(e) => setCreateName(e.target.value)}
                    placeholder="Contoh: Kamar 304"
                    autoComplete="off"
                  />
                </div>
                <div>
                  <label htmlFor="create-pass" className="mb-1.5 block text-xs font-medium text-muted">
                    Kata Sandi Kamar
                  </label>
                  <div className="input-group">
                    <input
                      id="create-pass"
                      type={showCreatePass ? "text" : "password"}
                      className="input-bare"
                      value={createPass}
                      onChange={(e) => setCreatePass(e.target.value)}
                      placeholder="Minimal 4 karakter"
                    />
                    <button
                      type="button"
                      className="shrink-0 text-subtle hover:text-fg"
                      onClick={() => setShowCreatePass((v) => !v)}
                      aria-label={showCreatePass ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"}
                    >
                      {showCreatePass ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </div>
                <div>
                  <label htmlFor="create-admin" className="mb-1.5 block text-xs font-medium text-muted">
                    Nama Admin (Kamu)
                  </label>
                  <input
                    id="create-admin"
                    className="input"
                    value={adminName}
                    onChange={(e) => setAdminName(e.target.value)}
                    placeholder="Contoh: Kelana"
                  />
                </div>
                <div>
                  <label htmlFor="create-others" className="mb-1.5 block text-xs font-medium text-muted">
                    Penghuni Lain <span className="font-normal text-subtle">(opsional, pisahkan koma)</span>
                  </label>
                  <input
                    id="create-others"
                    className="input"
                    value={otherMembersText}
                    onChange={(e) => setOtherMembersText(e.target.value)}
                    placeholder="Contoh: Satria, Wildan, Bagas"
                  />
                </div>

                {err && (
                  <p className="flex items-start gap-2 text-xs text-bad" role="alert">
                    <CircleAlert size={14} className="mt-0.5 shrink-0" />
                    <span>{err}</span>
                  </p>
                )}

                <button
                  type="submit"
                  className="btn btn-primary mt-1 h-10 w-full rounded-xl text-[13.5px]"
                  disabled={busy !== null}
                >
                  {busy === "create" && <Loader2 size={15} className="animate-spin" />}
                  {busy === "create" ? "Membuat kamar..." : "Buat & Masuk Kamar"}
                </button>
              </form>
            )}

            <div className="mt-5 border-t border-line pt-4">
              <button
                type="button"
                className="btn btn-secondary h-10 w-full rounded-xl text-[13px]"
                disabled={busy !== null}
                onClick={() => void handleDemo()}
              >
                {busy === "demo" ? <Loader2 size={15} className="animate-spin" /> : <FlaskConical size={15} />}
                {busy === "demo" ? "Menghubungkan ke kamar demo..." : "Coba Kamar Demo"}
              </button>
              <p className="mt-2.5 text-center text-[11.5px] text-subtle">
                Demo: <span className="font-medium text-muted">Kos Melati 2B</span> · Sandi:{" "}
                <span className="rp font-medium text-muted">sekamar123</span>
              </p>
            </div>
          </>
        )}
      </section>
    </main>
  );
}
