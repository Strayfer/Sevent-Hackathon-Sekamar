import { createDemoState } from "./demo";
import { applyIncomingRemoteState, normalizeRoomState, setSyncStatus } from "./storage";
import { normalizeRoomCode, supabase } from "./supabase";
import type { AppState } from "./types";

export const DEMO_ROOM_CODE = "kos-melati-2b";

/** Fetch a room's shared JSONB state by normalized roomCode from Supabase `public.rooms`. */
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

/** Upsert a room's full state into Supabase `public.rooms`. */
export async function upsertRoomState(state: AppState): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: true };
  const { error } = await supabase
    .from("rooms")
    .upsert(
      {
        code: state.roomCode,
        state,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "code" },
    );
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}

/** Load shared demo room `kos-melati-2b` from Supabase, or seed & upsert it if it doesn't exist yet. */
export async function loadOrSeedDemoRoom(): Promise<AppState> {
  if (supabase) {
    try {
      const existing = await fetchRoomByCode(DEMO_ROOM_CODE);
      if (existing) return existing;
      const seeded = createDemoState();
      await upsertRoomState(seeded);
      return seeded;
    } catch {
      return createDemoState();
    }
  }
  return createDemoState();
}

/** Subscribe to real-time Postgres changes on `public.rooms` for a specific `roomCode`. */
export function subscribeToRoomRealtime(roomCode: string): () => void {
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
        const record = payload.new as { state?: unknown } | null;
        if (!record?.state) return;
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
