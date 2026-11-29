"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import EntryScreen from "@/components/EntryScreen";
import SetupScreen from "@/components/SetupScreen";
import AIScreen from "@/components/AIScreen";
import { fetchRoomByCode, subscribeToRoomRealtime } from "@/lib/roomSync";
import {
  applyIncomingRemoteState,
  getServerSnapshot,
  getSessionServerSnapshot,
  getSessionSnapshot,
  getSnapshot,
  resolveActiveMemberId,
  setActiveMemberId,
  setLocalSession,
  setState,
  setSyncStatus,
  subscribe,
  subscribeSession,
} from "@/lib/storage";
import type { AppState } from "@/lib/types";

const emptySub = () => () => {};

export default function Page() {
  const mounted = useSyncExternalStore(emptySub, () => true, () => false);
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const session = useSyncExternalStore(subscribeSession, getSessionSnapshot, getSessionServerSnapshot);
  const [view, setView] = useState<"ai" | "setup">("ai");
  const [newlyCreated, setNewlyCreated] = useState(false);
  const [fetchedCode, setFetchedCode] = useState<string | null>(null);

  const activeRoomCode = session?.roomCode ?? null;

  // Keep Supabase Realtime subscription & initial remote hydration synced to the local session's roomCode
  useEffect(() => {
    if (!mounted || !activeRoomCode) {
      setSyncStatus("offline");
      return;
    }

    let cancelled = false;
    const localState = getSnapshot();
    const needsInitialFetch = !localState || localState.roomCode !== activeRoomCode;

    void fetchRoomByCode(activeRoomCode)
      .then((remote) => {
        if (cancelled) return;
        if (remote) {
          const cur = getSnapshot();
          if (!cur || cur.roomCode !== activeRoomCode) {
            setState(remote, { pushRemote: false });
          } else {
            applyIncomingRemoteState(remote);
          }
        } else if (needsInitialFetch) {
          // Saved session points to a room that no longer exists on Supabase or locally
          setLocalSession(null);
        }
      })
      .finally(() => {
        if (!cancelled) setFetchedCode(activeRoomCode);
      });

    const unsubscribe = subscribeToRoomRealtime(activeRoomCode);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [mounted, activeRoomCode]);

  function handleEnterRoom(room: AppState, memberId: string, opts?: { newlyCreated?: boolean }) {
    setState(room, { pushRemote: false });
    setLocalSession({ roomCode: room.roomCode, activeMemberId: memberId });
    setFetchedCode(room.roomCode);
    if (opts?.newlyCreated) {
      setNewlyCreated(true);
      setView("setup");
    } else {
      setNewlyCreated(false);
      setView("ai");
    }
  }

  function handleLeaveRoom() {
    setLocalSession(null);
    setSyncStatus("offline");
    setFetchedCode(null);
    setNewlyCreated(false);
    setView("ai");
  }

  function handleSwitchMember(memberId: string) {
    setActiveMemberId(memberId);
  }

  if (!mounted || state === undefined) return <div className="h-dvh app-canvas" />;

  // No local session -> show Room Access Gate (Masuk Kamar / Buat Kamar / Coba Kamar Demo)
  if (!session) {
    return <EntryScreen onEnterRoom={handleEnterRoom} />;
  }

  // Waiting for initial remote fetch when switching rooms
  if (!state || state.roomCode !== session.roomCode) {
    if (fetchedCode !== session.roomCode) {
      return (
        <div className="app-canvas flex h-dvh items-center justify-center">
          <p className="text-sm text-muted">Menghubungkan ke kamar...</p>
        </div>
      );
    }
    return <EntryScreen onEnterRoom={handleEnterRoom} />;
  }

  const activeMemberId = resolveActiveMemberId(state, session);

  if (view === "setup") {
    return (
      <SetupScreen
        state={state}
        activeMemberId={activeMemberId}
        isOnboarding={false}
        initialTab={newlyCreated ? "tugas" : "umum"}
        createdBanner={newlyCreated}
        onDone={() => {
          setNewlyCreated(false);
          setView("ai");
        }}
        onGoHome={handleLeaveRoom}
      />
    );
  }

  return (
    <AIScreen
      state={state}
      activeMemberId={activeMemberId}
      onSwitchMember={handleSwitchMember}
      onOpenSettings={() => {
        setNewlyCreated(false);
        setView("setup");
      }}
      onLeaveRoom={handleLeaveRoom}
    />
  );
}
