"use client";

import { useState } from "react";
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  CircleAlert,
  Eye,
  EyeOff,
  Loader2,
  MailCheck,
  Moon,
  PlayCircle,
  Sun,
} from "lucide-react";
import { Logo } from "./ui";
import A11yMenu from "./A11yMenu";
import {
  sendPasswordResetEmail,
  signInWithEmail,
  signUpWithEmail,
  updatePasswordAfterRecovery,
  validatePasswordStrength,
} from "@/lib/auth";
import { setLang, tr, useLang } from "@/lib/i18n";
import { toggleTheme } from "@/lib/storage";

type AuthMode = "signin" | "signup" | "forgot" | "verify_pending" | "reset_password";

export default function AuthScreen({
  initialMode = "signin",
  hasPendingInvite = false,
  onPasswordRecovered,
  onOpenReadOnlyDemo,
}: {
  initialMode?: "signin" | "reset_password";
  hasPendingInvite?: boolean;
  onPasswordRecovered?: () => void;
  onOpenReadOnlyDemo: () => void;
}) {
  const lang = useLang();
  const [mode, setMode] = useState<AuthMode>(initialMode);

  // Sign In fields
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);

  // Sign Up fields
  const [displayName, setDisplayName] = useState("");
  const [confirmPass, setConfirmPass] = useState("");
  const [showConfirm, setShowConfirm] = useState(false);
  const [pendingEmail, setPendingEmail] = useState("");

  // Reset Password fields
  const [newPassword, setNewPassword] = useState("");
  const [newConfirm, setNewConfirm] = useState("");

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [info, setInfo] = useState("");

  const strength = validatePasswordStrength(mode === "reset_password" ? newPassword : password);

  function formatAuthError(raw: string | undefined, rateLimited: boolean | undefined, fallback: string): string {
    const msg = raw?.trim() || fallback;
    const lower = msg.toLowerCase();
    const isRateLimited =
      Boolean(rateLimited) ||
      lower.includes("rate limit") ||
      lower.includes("email rate limit exceeded") ||
      lower.includes("too many requests") ||
      lower.includes("429");
    if (!isRateLimited) return msg;
    const suffix = tr(
      lang,
      "(batas limit dari server Supabase — silakan gunakan tombol Lihat Demo untuk Juri di bawah)",
      "(rate limit from Supabase's server — please use the Judge Demo button below)",
    );
    return `${msg} ${suffix}`;
  }

  async function handleSignIn(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setInfo("");
    if (!email.trim() || !email.includes("@")) {
      setErr(tr(lang, "Masukkan alamat email yang valid.", "Please enter a valid email address."));
      return;
    }
    if (!password) {
      setErr(tr(lang, "Masukkan kata sandi.", "Please enter your password."));
      return;
    }
    setBusy(true);
    try {
      const res = await signInWithEmail(email, password);
      if (!res.ok) setErr(formatAuthError(res.error, res.rateLimited, tr(lang, "Gagal masuk.", "Sign-in failed.")));
    } finally {
      setBusy(false);
    }
  }

  async function handleSignUp(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setInfo("");
    if (displayName.trim().length < 2) {
      setErr(tr(lang, "Nama lengkap minimal 2 karakter.", "Display name must be at least 2 characters."));
      return;
    }
    if (!email.trim() || !email.includes("@")) {
      setErr(tr(lang, "Masukkan alamat email yang valid.", "Please enter a valid email address."));
      return;
    }
    if (!strength.valid) {
      setErr(
        tr(
          lang,
          "Kata sandi minimal 8 karakter dan mengandung huruf besar, huruf kecil, serta angka.",
          "Password must be at least 8 characters and include uppercase, lowercase, and a number.",
        ),
      );
      return;
    }
    if (password !== confirmPass) {
      setErr(tr(lang, "Konfirmasi kata sandi tidak cocok.", "Password confirmation does not match."));
      return;
    }

    setBusy(true);
    try {
      const res = await signUpWithEmail(displayName, email, password);
      if (!res.ok) {
        setErr(formatAuthError(res.error, res.rateLimited, tr(lang, "Pendaftaran gagal.", "Sign-up failed.")));
        return;
      }
      if (res.needsConfirmation) {
        setPendingEmail(email.trim().toLowerCase());
        setMode("verify_pending");
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleForgot(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setInfo("");
    if (!email.trim() || !email.includes("@")) {
      setErr(tr(lang, "Masukkan alamat email akunmu.", "Please enter your account email."));
      return;
    }
    setBusy(true);
    try {
      const res = await sendPasswordResetEmail(email);
      if (!res.ok) {
        setErr(
          formatAuthError(
            res.error,
            res.rateLimited,
            tr(lang, "Gagal mengirim tautan reset.", "Could not send reset link."),
          ),
        );
        return;
      }
      setInfo(
        tr(
          lang,
          "Tautan pemulihan kata sandi telah dikirim ke emailmu. Periksa kotak masuk atau folder spam.",
          "A password recovery link has been sent to your email. Check your inbox or spam folder.",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleResetPassword(e: React.FormEvent) {
    e.preventDefault();
    setErr("");
    setInfo("");
    if (!strength.valid) {
      setErr(
        tr(
          lang,
          "Kata sandi baru minimal 8 karakter dengan huruf besar, huruf kecil, dan angka.",
          "New password must be at least 8 characters with uppercase, lowercase, and a number.",
        ),
      );
      return;
    }
    if (newPassword !== newConfirm) {
      setErr(tr(lang, "Konfirmasi kata sandi tidak cocok.", "Password confirmation does not match."));
      return;
    }
    setBusy(true);
    try {
      const res = await updatePasswordAfterRecovery(newPassword);
      if (!res.ok) {
        setErr(res.error ?? tr(lang, "Gagal memperbarui kata sandi.", "Could not update password."));
        return;
      }
      onPasswordRecovered?.();
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="app-canvas relative flex min-h-dvh items-center justify-center overflow-x-hidden px-4 py-10 pb-[max(2.5rem,env(safe-area-inset-bottom))]">
      {/* Top-right controls: ID/EN toggle, Accessibility, Theme */}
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
          aria-label={tr(lang, "Ganti tema terang atau gelap", "Toggle light or dark theme")}
          title={tr(lang, "Ganti tema terang atau gelap", "Toggle light or dark theme")}
        >
          <Sun size={15} className="hidden dark:block" />
          <Moon size={15} className="dark:hidden" />
        </button>
      </div>

      <section className="card animate-rise w-full max-w-md p-5 sm:p-7">
        <div className="flex flex-col items-center text-center">
          <Logo size={48} />
          <h1 className="hero-title mt-3.5">Sekamar</h1>
          <p className="mt-1.5 max-w-xs text-[13.5px] leading-[1.55] text-muted">
            {tr(
              lang,
              "Koordinator giliran tugas, bukti transaksi, dan sejarah kamar dengan akun terverifikasi.",
              "Synced roommate coordinator for chores, transaction proofs, and room history.",
            )}
          </p>
        </div>

        {hasPendingInvite && (mode === "signin" || mode === "signup") && (
          <div className="mt-4 rounded-xl border border-[var(--accent)]/30 bg-accent-soft px-3.5 py-2.5 text-center text-xs text-fg">
            {tr(
              lang,
              "Undangan kamar terdeteksi — masuk atau daftar akun terlebih dahulu untuk bergabung.",
              "Room invitation detected — sign in or create an account to join the room.",
            )}
          </div>
        )}

        {/* Email Verification Pending View */}
        {mode === "verify_pending" ? (
          <div className="mt-6 flex flex-col items-center text-center">
            <span className="flex h-12 w-12 items-center justify-center rounded-full bg-ok-soft text-ok">
              <MailCheck size={22} />
            </span>
            <h2 className="mt-3 text-[15px] font-semibold text-fg">
              {tr(lang, "Verifikasi Emailmu", "Verify Your Email")}
            </h2>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">
              {tr(
                lang,
                `Kami telah mengirim tautan konfirmasi ke ${pendingEmail}. Buka tautan tersebut untuk mengaktifkan akun, lalu masuk kembali.`,
                `We sent a confirmation link to ${pendingEmail}. Open the link to activate your account, then sign in.`,
              )}
            </p>
            <button
              type="button"
              className="btn btn-primary mt-5 h-10 w-full rounded-xl text-[13.5px]"
              onClick={() => {
                setMode("signin");
                setErr("");
                setInfo("");
              }}
            >
              {tr(lang, "Kembali ke Masuk", "Back to Sign In")}
            </button>
          </div>
        ) : mode === "reset_password" ? (
          /* Password Recovery Completion Form */
          <form className="mt-6 flex flex-col gap-3.5" onSubmit={(e) => void handleResetPassword(e)}>
            <h2 className="text-[15px] font-semibold text-fg">
              {tr(lang, "Atur Kata Sandi Baru", "Set a New Password")}
            </h2>
            <div>
              <label htmlFor="reset-pass" className="mb-1.5 block text-xs font-medium text-muted">
                {tr(lang, "Kata Sandi Baru", "New Password")}
              </label>
              <div className="input-group">
                <input
                  id="reset-pass"
                  type={showPass ? "text" : "password"}
                  className="input-bare"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder={tr(lang, "Minimal 8 karakter", "At least 8 characters")}
                />
                <button
                  type="button"
                  className="shrink-0 text-subtle hover:text-fg"
                  onClick={() => setShowPass((v) => !v)}
                  aria-label={tr(lang, "Tampilkan kata sandi", "Toggle password visibility")}
                >
                  {showPass ? <EyeOff size={15} /> : <Eye size={15} />}
                </button>
              </div>
            </div>
            <div>
              <label htmlFor="reset-confirm" className="mb-1.5 block text-xs font-medium text-muted">
                {tr(lang, "Konfirmasi Kata Sandi", "Confirm Password")}
              </label>
              <input
                id="reset-confirm"
                type="password"
                className="input"
                value={newConfirm}
                onChange={(e) => setNewConfirm(e.target.value)}
                placeholder={tr(lang, "Ulangi kata sandi baru", "Repeat new password")}
              />
            </div>
            {err && (
              <p className="flex items-start gap-2 text-xs text-bad" role="alert">
                <CircleAlert size={14} className="mt-0.5 shrink-0" />
                <span>{err}</span>
              </p>
            )}
            <button type="submit" className="btn btn-primary h-10 w-full rounded-xl text-[13.5px]" disabled={busy}>
              {busy && <Loader2 size={15} className="animate-spin" />}
              {tr(lang, "Simpan Kata Sandi Baru", "Save New Password")}
            </button>
          </form>
        ) : mode === "forgot" ? (
          /* Forgot Password Form */
          <form className="mt-6 flex flex-col gap-3.5" onSubmit={(e) => void handleForgot(e)}>
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-semibold text-fg">
                {tr(lang, "Pulihkan Kata Sandi", "Recover Password")}
              </h2>
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => {
                  setMode("signin");
                  setErr("");
                  setInfo("");
                }}
              >
                <ArrowLeft size={13} />
                {tr(lang, "Kembali", "Back")}
              </button>
            </div>
            <p className="text-xs text-muted">
              {tr(
                lang,
                "Masukkan email akunmu dan kami akan mengirimkan tautan untuk mengatur ulang kata sandi.",
                "Enter your account email and we will send a link to reset your password.",
              )}
            </p>
            <div>
              <label htmlFor="forgot-email" className="mb-1.5 block text-xs font-medium text-muted">
                Email
              </label>
              <input
                id="forgot-email"
                type="email"
                className="input"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nama@email.com"
                autoComplete="email"
              />
            </div>
            {err && (
              <p className="flex items-start gap-2 text-xs text-bad" role="alert">
                <CircleAlert size={14} className="mt-0.5 shrink-0" />
                <span>{err}</span>
              </p>
            )}
            {info && (
              <p className="flex items-start gap-2 rounded-xl bg-ok-soft px-3 py-2 text-xs text-ok" role="status">
                <CheckCircle2 size={14} className="mt-0.5 shrink-0" />
                <span>{info}</span>
              </p>
            )}
            <button type="submit" className="btn btn-primary h-10 w-full rounded-xl text-[13.5px]" disabled={busy}>
              {busy && <Loader2 size={15} className="animate-spin" />}
              {tr(lang, "Kirim Tautan Pemulihan", "Send Recovery Link")}
            </button>
          </form>
        ) : (
          /* Sign In | Sign Up Tabs */
          <>
            <div
              className="mt-6 grid grid-cols-2 gap-1 rounded-xl border border-line bg-surface2 p-1"
              role="tablist"
              aria-label={tr(lang, "Autentikasi akun", "Account authentication")}
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === "signin"}
                onClick={() => {
                  setMode("signin");
                  setErr("");
                  setInfo("");
                }}
                className={`rounded-lg py-2 text-[13px] font-medium transition-colors ${
                  mode === "signin" ? "bg-cta text-cta-fg" : "text-muted hover:text-fg"
                }`}
              >
                {tr(lang, "Masuk", "Sign In")}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "signup"}
                onClick={() => {
                  setMode("signup");
                  setErr("");
                  setInfo("");
                }}
                className={`rounded-lg py-2 text-[13px] font-medium transition-colors ${
                  mode === "signup" ? "bg-cta text-cta-fg" : "text-muted hover:text-fg"
                }`}
              >
                {tr(lang, "Daftar", "Sign Up")}
              </button>
            </div>

            {mode === "signin" ? (
              <form className="mt-5 flex flex-col gap-3.5" onSubmit={(e) => void handleSignIn(e)}>
                <div>
                  <label htmlFor="auth-email" className="mb-1.5 block text-xs font-medium text-muted">
                    Email
                  </label>
                  <input
                    id="auth-email"
                    type="email"
                    className="input"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nama@email.com"
                    autoComplete="email"
                  />
                </div>
                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label htmlFor="auth-pass" className="text-xs font-medium text-muted">
                      {tr(lang, "Kata Sandi", "Password")}
                    </label>
                    <button
                      type="button"
                      className="text-[11.5px] font-medium text-accent hover:underline"
                      onClick={() => {
                        setMode("forgot");
                        setErr("");
                        setInfo("");
                      }}
                    >
                      {tr(lang, "Lupa kata sandi?", "Forgot password?")}
                    </button>
                  </div>
                  <div className="input-group">
                    <input
                      id="auth-pass"
                      type={showPass ? "text" : "password"}
                      className="input-bare"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={tr(lang, "Masukkan kata sandi", "Enter password")}
                      autoComplete="current-password"
                    />
                    <button
                      type="button"
                      className="shrink-0 text-subtle hover:text-fg"
                      onClick={() => setShowPass((v) => !v)}
                      aria-label={
                        showPass
                          ? tr(lang, "Sembunyikan kata sandi", "Hide password")
                          : tr(lang, "Tampilkan kata sandi", "Show password")
                      }
                    >
                      {showPass ? <EyeOff size={15} /> : <Eye size={15} />}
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
                  disabled={busy}
                >
                  {busy && <Loader2 size={15} className="animate-spin" />}
                  {busy ? tr(lang, "Memeriksa akun...", "Signing in...") : tr(lang, "Masuk", "Sign In")}
                </button>
              </form>
            ) : (
              <form className="mt-5 flex flex-col gap-3.5" onSubmit={(e) => void handleSignUp(e)}>
                <div>
                  <label htmlFor="signup-name" className="mb-1.5 block text-xs font-medium text-muted">
                    {tr(lang, "Nama Lengkap / Panggilan", "Full Name / Display Name")}
                  </label>
                  <input
                    id="signup-name"
                    className="input"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder={tr(lang, "Contoh: Kelana Putra", "e.g., Kelana Putra")}
                    autoComplete="name"
                  />
                </div>
                <div>
                  <label htmlFor="signup-email" className="mb-1.5 block text-xs font-medium text-muted">
                    Email
                  </label>
                  <input
                    id="signup-email"
                    type="email"
                    className="input"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nama@email.com"
                    autoComplete="email"
                  />
                </div>
                <div>
                  <label htmlFor="signup-pass" className="mb-1.5 block text-xs font-medium text-muted">
                    {tr(lang, "Kata Sandi", "Password")}
                  </label>
                  <div className="input-group">
                    <input
                      id="signup-pass"
                      type={showPass ? "text" : "password"}
                      className="input-bare"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={tr(lang, "Minimal 8 karakter", "At least 8 characters")}
                      autoComplete="new-password"
                    />
                    <button
                      type="button"
                      className="shrink-0 text-subtle hover:text-fg"
                      onClick={() => setShowPass((v) => !v)}
                      aria-label={tr(lang, "Tampilkan kata sandi", "Toggle password visibility")}
                    >
                      {showPass ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                  {password.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px]">
                      <span className={`inline-flex items-center gap-1 ${strength.hasLength ? "text-ok" : "text-subtle"}`}>
                        <Check size={11} /> 8+ {tr(lang, "karakter", "chars")}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 ${
                          strength.hasUpper && strength.hasLower ? "text-ok" : "text-subtle"
                        }`}
                      >
                        <Check size={11} /> {tr(lang, "Besar & kecil", "Upper & lower")}
                      </span>
                      <span className={`inline-flex items-center gap-1 ${strength.hasNumber ? "text-ok" : "text-subtle"}`}>
                        <Check size={11} /> {tr(lang, "Angka", "Number")}
                      </span>
                    </div>
                  )}
                </div>
                <div>
                  <label htmlFor="signup-confirm" className="mb-1.5 block text-xs font-medium text-muted">
                    {tr(lang, "Konfirmasi Kata Sandi", "Confirm Password")}
                  </label>
                  <div className="input-group">
                    <input
                      id="signup-confirm"
                      type={showConfirm ? "text" : "password"}
                      className="input-bare"
                      value={confirmPass}
                      onChange={(e) => setConfirmPass(e.target.value)}
                      placeholder={tr(lang, "Ulangi kata sandi", "Repeat password")}
                      autoComplete="new-password"
                    />
                    <button
                      type="button"
                      className="shrink-0 text-subtle hover:text-fg"
                      onClick={() => setShowConfirm((v) => !v)}
                      aria-label={tr(lang, "Tampilkan konfirmasi", "Toggle confirmation visibility")}
                    >
                      {showConfirm ? <EyeOff size={15} /> : <Eye size={15} />}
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
                  disabled={busy}
                >
                  {busy && <Loader2 size={15} className="animate-spin" />}
                  {busy ? tr(lang, "Mendaftarkan akun...", "Creating account...") : tr(lang, "Buat Akun", "Create Account")}
                </button>
              </form>
            )}

            {/* Prominent Judge Interactive Demo CTA right below primary submit */}
            <div className="mt-4 flex flex-col items-center gap-2.5">
              <div className="flex w-full items-center gap-3">
                <span className="h-px flex-1 bg-line" aria-hidden="true" />
                <span className="text-[11px] font-medium uppercase tracking-wider text-subtle">
                  {tr(lang, "atau", "or")}
                </span>
                <span className="h-px flex-1 bg-line" aria-hidden="true" />
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={onOpenReadOnlyDemo}
                className="flex w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-[var(--accent)]/60 bg-accent-soft px-4 py-3 text-center transition-all hover:border-[var(--accent)] hover:bg-[color-mix(in_srgb,var(--accent)_22%,transparent)] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50"
              >
                <span className="inline-flex items-center justify-center gap-2 text-[13.5px] font-semibold text-fg">
                  <PlayCircle size={17} className="shrink-0 text-accent" />
                  <span>
                    {tr(lang, "Lihat Demo (Untuk Juri — Tanpa Login)", "View Demo (For Judges — No Login Required)")}
                  </span>
                </span>
                <span className="text-[11.5px] leading-snug text-muted">
                  {tr(
                    lang,
                    "Coba semua fitur secara interaktif tanpa akun & bebas limit server",
                    "Try all features interactively without an account or rate limits",
                  )}
                </span>
              </button>
            </div>
          </>
        )}
      </section>
    </main>
  );
}
