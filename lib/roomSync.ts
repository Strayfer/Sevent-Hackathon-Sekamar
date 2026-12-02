import { DEFAULT_MONTHLY_BUDGET } from "./budget";
import { applyIncomingRemoteState, normalizeRoomState, setSyncStatus } from "./storage";
import { normalizeRoomCode, supabase } from "./supabase";
import type { AppState, RoomInviteRecord, RoomMembershipSummary, RoomType } from "./types";

export interface RoomMemberRow {
  room_code: string;
  user_id: string;
  member_id: string;
  role: "admin" | "member";
}

export interface CreatedInvitePayload {
  id: string;
  roomCode: string;
  token: string;
  expiresAt: string;
  maxUses: number;
  label: string;
  claimMemberId: string | null;
}

/** Fetch a room's shared JSONB state by normalized roomCode (enforced by Supabase RLS). */
export async function fetchRoomByCode(roomCode: string): Promise<AppState | null> {
  const code = normalizeRoomCode(roomCode);
  if (!code || !supabase) return null;
  const { data, error } = await supabase
    .from("rooms")
    .select("state")
    .eq("code", code)
    .maybeSingle();
  if (error || !data?.state) return null;
  return normalizeRoomState(data.state);
}

/** Fetch trusted room membership rows for the current room (enforced by Supabase RLS). */
export async function fetchRoomMemberships(roomCode: string): Promise<RoomMemberRow[]> {
  const code = normalizeRoomCode(roomCode);
  if (!code || !supabase) return [];
  const { data, error } = await supabase
    .from("room_members")
    .select("room_code, user_id, member_id, role")
    .eq("room_code", code);
  if (error || !Array.isArray(data)) return [];
  return data as RoomMemberRow[];
}

/** List all rooms the currently authenticated user belongs to, with trusted roles. */
export async function listMyRooms(): Promise<{ rooms: RoomMembershipSummary[]; error?: string }> {
  if (!supabase) return { rooms: [], error: "Supabase belum dikonfigurasi." };
  const { data, error } = await supabase.rpc("list_my_rooms");
  if (error) {
    return { rooms: [], error: error.message };
  }
  const rows = Array.isArray(data) ? data : [];
  const rooms: RoomMembershipSummary[] = rows.map((r: Record<string, unknown>) => ({
    roomCode: String(r.room_code ?? ""),
    roomName: String(r.room_name ?? r.room_code ?? ""),
    description: String(r.description ?? ""),
    role: r.role === "admin" ? "admin" : "member",
    memberId: String(r.member_id ?? ""),
    memberCount: Number(r.member_count ?? 1),
    updatedAt: String(r.updated_at ?? new Date().toISOString()),
  }));
  return { rooms };
}

/** Atomically create a room and assign the authenticated creator as trusted admin via RPC. */
export async function createRoomWithAdmin(
  name: string,
  description = "",
  roomType: RoomType = "Kost",
): Promise<{
  ok: boolean;
  roomCode?: string;
  memberId?: string;
  role?: "admin";
  state?: AppState;
  error?: string;
}> {
  if (!supabase) return { ok: false, error: "Supabase belum dikonfigurasi." };
  const { data, error } = await supabase.rpc("create_room_with_admin", {
    p_name: name.trim(),
    p_description: description.trim(),
    p_room_type: roomType,
  });
  if (error || !data) {
    return { ok: false, error: error?.message ?? "Gagal membuat kamar." };
  }
  const payload = data as {
    room_code?: string;
    member_id?: string;
    role?: "admin";
    state?: unknown;
  };
  const normalized = normalizeRoomState(payload.state);
  if (!normalized || !payload.room_code || !payload.member_id) {
    return { ok: false, error: "Data kamar baru tidak lengkap." };
  }
  const state: AppState =
    normalized.room.budget === 100000 &&
    normalized.stateVersion === 1 &&
    normalized.chores.length === 0 &&
    normalized.expenses.length === 0
      ? {
          ...normalized,
          room: { ...normalized.room, budget: DEFAULT_MONTHLY_BUDGET },
        }
      : normalized;
  if (state !== normalized) {
    void supabase
      .from("rooms")
      .update({ state, updated_at: new Date().toISOString() })
      .eq("code", payload.room_code);
  }
  return {
    ok: true,
    roomCode: payload.room_code,
    memberId: payload.member_id,
    role: "admin",
    state,
  };
}

/** Generate a cryptographically random private invitation (Admin ONLY, SHA-256 hashed in DB). */
export async function createRoomInvite(
  roomCode: string,
  opts?: { expiresHours?: number; maxUses?: number; label?: string; claimMemberId?: string | null },
): Promise<{ ok: boolean; invite?: CreatedInvitePayload; error?: string }> {
  if (!supabase) return { ok: false, error: "Supabase belum dikonfigurasi." };
  const { data, error } = await supabase.rpc("create_room_invite", {
    p_room_code: normalizeRoomCode(roomCode),
    p_expires_hours: opts?.expiresHours ?? 72,
    p_max_uses: opts?.maxUses ?? 1,
    p_label: opts?.label?.trim() ?? "",
    p_claim_member_id: opts?.claimMemberId ?? null,
  });
  if (error || !data) {
    return { ok: false, error: error?.message ?? "Gagal membuat undangan." };
  }
  const d = data as Record<string, unknown>;
  return {
    ok: true,
    invite: {
      id: String(d.id ?? ""),
      roomCode: String(d.room_code ?? roomCode),
      token: String(d.token ?? ""),
      expiresAt: String(d.expires_at ?? ""),
      maxUses: Number(d.max_uses ?? 1),
      label: String(d.label ?? ""),
      claimMemberId: typeof d.claim_member_id === "string" ? d.claim_member_id : null,
    },
  };
}

/** List invitation metadata for a room (RLS enforces Admin-only read). */
export async function listRoomInvites(roomCode: string): Promise<RoomInviteRecord[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from("room_invites")
    .select("id, room_code, label, created_at, expires_at, max_uses, used_count, revoked_at, claim_member_id")
    .eq("room_code", normalizeRoomCode(roomCode))
    .order("created_at", { ascending: false });
  if (error || !Array.isArray(data)) return [];
  return data.map((row: Record<string, unknown>) => ({
    id: String(row.id ?? ""),
    roomCode: String(row.room_code ?? roomCode),
    label: String(row.label ?? ""),
    createdAt: String(row.created_at ?? ""),
    expiresAt: String(row.expires_at ?? ""),
    maxUses: Number(row.max_uses ?? 1),
    usedCount: Number(row.used_count ?? 0),
    revokedAt: typeof row.revoked_at === "string" ? row.revoked_at : null,
    claimMemberId: typeof row.claim_member_id === "string" ? row.claim_member_id : null,
  }));
}

/** Revoke an active invitation (Admin ONLY via RPC). */
export async function revokeRoomInvite(inviteId: string): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: false, error: "Supabase belum dikonfigurasi." };
  const { error } = await supabase.rpc("revoke_room_invite", { p_invite_id: inviteId });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/** Redeem a private invite token for the authenticated user (transactional, assigns 'member' role). */
export async function redeemRoomInvite(token: string): Promise<{
  ok: boolean;
  roomCode?: string;
  memberId?: string;
  role?: "member";
  state?: AppState;
  error?: string;
}> {
  if (!supabase) return { ok: false, error: "Supabase belum dikonfigurasi." };
  const { data, error } = await supabase.rpc("redeem_room_invite", {
    p_token: token.trim(),
  });
  if (error || !data) {
    return { ok: false, error: error?.message ?? "Undangan tidak valid atau sudah kedaluwarsa." };
  }
  const d = data as {
    room_code?: string;
    member_id?: string;
    role?: "member";
    state?: unknown;
  };
  const state = normalizeRoomState(d.state);
  if (!state || !d.room_code || !d.member_id) {
    return { ok: false, error: "Gagal memuat kamar setelah bergabung." };
  }
  return {
    ok: true,
    roomCode: d.room_code,
    memberId: d.member_id,
    role: "member",
    state,
  };
}

/** Transfer Admin role inside trusted Postgres transaction (Admin ONLY). */
export async function transferRoomAdminRpc(
  roomCode: string,
  targetMemberId: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: false, error: "Supabase belum dikonfigurasi." };
  const { error } = await supabase.rpc("transfer_room_admin", {
    p_room_code: normalizeRoomCode(roomCode),
    p_target_member_id: targetMemberId,
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/** Remove a non-admin member from room_members (Admin ONLY). */
export async function removeRoomMemberRpc(
  roomCode: string,
  targetMemberId: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: false, error: "Supabase belum dikonfigurasi." };
  const { error } = await supabase.rpc("remove_room_member_auth", {
    p_room_code: normalizeRoomCode(roomCode),
    p_target_member_id: targetMemberId,
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/** Permanently delete a room and all associated storage receipts (Admin ONLY via RPC). */
export async function deleteRoom(roomCode: string): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: false, error: "Supabase belum dikonfigurasi." };
  const code = normalizeRoomCode(roomCode);
  if (!code) return { ok: false, error: "Kode kamar tidak valid." };
  const { error } = await supabase.rpc("delete_room", { p_room_code: code });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/** Subscribe to real-time Postgres changes on `public.rooms` for a specific authorized `roomCode`. */
export function subscribeToRoomRealtime(roomCode: string, onRoomDeleted?: () => void): () => void {
  const code = normalizeRoomCode(roomCode);
  if (!supabase || !code) {
    setSyncStatus("offline");
    return () => {};
  }

  setSyncStatus("connecting");
  const client = supabase;
  const chan = client
    .channel(`room:${code}`)
    .on(
      "postgres_changes",
      {
        event: "*",
        schema: "public",
        table: "rooms",
        filter: `code=eq.${code}`,
      },
      (payload) => {
        if (payload.eventType === "DELETE") {
          onRoomDeleted?.();
          return;
        }
        const record = payload.new as { state?: unknown } | null;
        if (!record || typeof record !== "object" || Object.keys(record).length === 0) {
          onRoomDeleted?.();
          return;
        }
        if (!record.state) return;
        const normalized = normalizeRoomState(record.state);
        if (normalized) {
          applyIncomingRemoteState(normalized);
        }
      },
    )
    .subscribe((status) => {
      if (status === "SUBSCRIBED") setSyncStatus("synced");
      else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        setSyncStatus("offline");
      } else {
        setSyncStatus("connecting");
      }
    });

  return () => {
    void client.removeChannel(chan);
  };
}
