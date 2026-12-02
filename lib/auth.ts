"use client";

import type { User } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import type { UserProfile } from "./types";

const PENDING_INVITE_KEY = "sekamar:pending_invite";

export function validatePasswordStrength(password: string): {
  valid: boolean;
  hasLength: boolean;
  hasUpper: boolean;
  hasLower: boolean;
  hasNumber: boolean;
} {
  const hasLength = password.length >= 8;
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasNumber = /\d/.test(password);
  return {
    valid: hasLength && hasUpper && hasLower && hasNumber,
    hasLength,
    hasUpper,
    hasLower,
    hasNumber,
  };
}

/** Extract a raw invitation token from either a bare code or a full ?invite=... URL. */
export function extractInviteToken(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return "";
  try {
    if (trimmed.includes("://") || trimmed.includes("?invite=")) {
      const url = new URL(trimmed.startsWith("http") ? trimmed : `https://sekamar.local/${trimmed.replace(/^\/+/, "")}`);
      const param = url.searchParams.get("invite");
      if (param) return param.trim();
    }
  } catch {
    // fall back to raw token
  }
  return trimmed;
}

export function stashPendingInvite(token: string | null): void {
  if (typeof window === "undefined") return;
  try {
    if (token && token.trim()) window.sessionStorage.setItem(PENDING_INVITE_KEY, token.trim());
    else window.sessionStorage.removeItem(PENDING_INVITE_KEY);
  } catch {
    // ignore
  }
}

export function readPendingInvite(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(PENDING_INVITE_KEY);
  } catch {
    return null;
  }
}

export async function getCurrentAccessToken(): Promise<string | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

export async function fetchOrCreateProfile(user: User): Promise<UserProfile> {
  const fallbackName =
    (typeof user.user_metadata?.display_name === "string" && user.user_metadata.display_name.trim()) ||
    (typeof user.user_metadata?.full_name === "string" && user.user_metadata.full_name.trim()) ||
    (user.email ? user.email.split("@")[0] : "Pengguna");

  if (!supabase) {
    return { id: user.id, email: user.email ?? "", displayName: fallbackName };
  }

  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("id, display_name")
      .eq("id", user.id)
      .maybeSingle();

    if (!error && data) {
      return {
        id: user.id,
        email: user.email ?? "",
        displayName: (data.display_name as string)?.trim() || fallbackName,
      };
    }

    if (!error && !data) {
      await supabase
        .from("profiles")
        .insert({ id: user.id, display_name: fallbackName })
        .select("id, display_name")
        .maybeSingle();
    }
  } catch {
    // Graceful fallback if profiles table migration is not yet applied
  }

  return { id: user.id, email: user.email ?? "", displayName: fallbackName };
}

export async function updateOwnDisplayName(
  userId: string,
  newDisplayName: string,
): Promise<{ ok: boolean; displayName: string; error?: string }> {
  const clean = newDisplayName.trim().slice(0, 60);
  if (clean.length < 2) {
    return { ok: false, displayName: clean, error: "Nama tampilan minimal 2 karakter." };
  }
  if (!supabase) {
    return { ok: false, displayName: clean, error: "Supabase belum dikonfigurasi." };
  }

  const { error } = await supabase
    .from("profiles")
    .upsert({ id: userId, display_name: clean, updated_at: new Date().toISOString() }, { onConflict: "id" });

  if (error) {
    return { ok: false, displayName: clean, error: error.message };
  }

  // Also keep display_name metadata in sync (non-authoritative cosmetic convenience only)
  void supabase.auth.updateUser({ data: { display_name: clean } });

  return { ok: true, displayName: clean };
}

function isSupabaseRateLimit(error: { message?: string; status?: number }): boolean {
  if (error.status === 429) return true;
  const msg = (error.message ?? "").toLowerCase();
  return (
    msg.includes("rate limit") ||
    msg.includes("email rate limit exceeded") ||
    msg.includes("too many requests") ||
    msg.includes("over_email_send_rate_limit")
  );
}

export async function signUpWithEmail(
  displayName: string,
  email: string,
  password: string,
): Promise<{ ok: boolean; needsConfirmation?: boolean; error?: string; rateLimited?: boolean }> {
  if (!supabase) {
    return { ok: false, error: "Layanan autentikasi Supabase belum tersedia." };
  }
  const cleanName = displayName.trim().slice(0, 60);
  const cleanEmail = email.trim().toLowerCase();
  const redirectTo = typeof window !== "undefined" ? `${window.location.origin}/` : undefined;

  const { data, error } = await supabase.auth.signUp({
    email: cleanEmail,
    password,
    options: {
      emailRedirectTo: redirectTo,
      data: { display_name: cleanName },
    },
  });

  if (error) {
    if (isSupabaseRateLimit(error)) {
      return { ok: false, error: error.message || "Email rate limit exceeded", rateLimited: true };
    }
    const msg = error.message.toLowerCase();
    if (msg.includes("already registered") || msg.includes("already exists") || msg.includes("duplicate")) {
      return { ok: false, error: "Email ini sudah terdaftar. Silakan masuk atau reset kata sandi." };
    }
    return { ok: false, error: error.message };
  }

  // Supabase returns empty identities array when email already exists with confirmation enabled
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    return { ok: false, error: "Email ini sudah terdaftar. Silakan masuk atau gunakan Lupa Kata Sandi." };
  }

  const needsConfirmation = !data.session;
  return { ok: true, needsConfirmation };
}

export async function signInWithEmail(
  email: string,
  password: string,
): Promise<{ ok: boolean; error?: string; rateLimited?: boolean }> {
  if (!supabase) {
    return { ok: false, error: "Layanan autentikasi Supabase belum tersedia." };
  }
  const { error } = await supabase.auth.signInWithPassword({
    email: email.trim().toLowerCase(),
    password,
  });

  if (error) {
    if (isSupabaseRateLimit(error)) {
      return { ok: false, error: error.message || "Email rate limit exceeded", rateLimited: true };
    }
    const msg = error.message.toLowerCase();
    if (msg.includes("email not confirmed")) {
      return { ok: false, error: "Email belum diverifikasi. Periksa kotak masuk atau folder spam emailmu." };
    }
    if (msg.includes("invalid login credentials")) {
      return { ok: false, error: "Email atau kata sandi salah." };
    }
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

export async function sendPasswordResetEmail(
  email: string,
): Promise<{ ok: boolean; error?: string; rateLimited?: boolean }> {
  if (!supabase) {
    return { ok: false, error: "Layanan autentikasi Supabase belum tersedia." };
  }
  const redirectTo = typeof window !== "undefined" ? `${window.location.origin}/` : undefined;
  const { error } = await supabase.auth.resetPasswordForEmail(email.trim().toLowerCase(), {
    redirectTo,
  });
  if (error) {
    if (isSupabaseRateLimit(error)) {
      return { ok: false, error: error.message || "Email rate limit exceeded", rateLimited: true };
    }
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

export async function updatePasswordAfterRecovery(newPassword: string): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) {
    return { ok: false, error: "Layanan autentikasi Supabase belum tersedia." };
  }
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

export async function signOutAccount(): Promise<void> {
  if (!supabase) return;
  await supabase.auth.signOut();
}
