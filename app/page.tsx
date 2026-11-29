"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Session } from "@supabase/supabase-js";
import AuthScreen from "@/components/AuthScreen";
import RoomHubScreen from "@/components/RoomHubScreen";
import SetupScreen from "@/components/SetupScreen";
import AIScreen from "@/components/AIScreen";
import TutorialOverlay from "@/components/TutorialOverlay";
import {
  extractInviteToken,
  fetchOrCreateProfile,
  readPendingInvite,
  signOutAccount,
  stashPendingInvite,
  updateOwnDisplayName,
} from "@/lib/auth";
import { createDemoState } from "@/lib/demo";
import { getLang, tr, useLang } from "@/lib/i18n";
import {
  fetchRoomByCode,
  fetchRoomMemberships,
  listMyRooms,
  subscribeToRoomRealtime,
} from "@/lib/roomSync";
import {
  applyIncomingRemoteState,
  getServerSnapshot,
  getSessionServerSnapshot,
  getSessionSnapshot,
  getSnapshot,
  setLocalSession,
  setState,
  setSyncStatus,
  subscribe,
  subscribeSession,
  updateState,
} from "@/lib/storage";
import { supabase } from "@/lib/supabase";
import {
  closeTutorialWithoutComplete,
  getCurrentTutorialStep,
  getTutorialServerSnapshot,
  getTutorialSnapshot,
  isTutorialDone,
  startTutorial,
  subscribeTutorial,
} from "@/lib/tutorial";
import type { AppState, RoomMembershipSummary, UserProfile } from "@/lib/types";

const emptySub = () => () => {};

export default function Page() {
  const lang = useLang();
  const mounted = useSyncExternalStore(emptySub, () => true, () => false);
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const localRoomPref = useSyncExternalStore(subscribeSession, getSessionSnapshot, getSessionServerSnapshot);
  const tutorial = useSyncExternalStore(subscribeTutorial, getTutorialSnapshot, getTutorialServerSnapshot);

  // Real Supabase Auth session state
  const [authReady, setAuthReady] = useState(!supabase);
  const [authSession, setAuthSession] = useState<Session | null>(null);
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [myRooms, setMyRooms] = useState<RoomMembershipSummary[]>([]);

  // Trusted room membership for the currently open room (sourced strictly from public.room_members)
  const [activeMembership, setActiveMembership] = useState<{
    roomCode: string;
    memberId: string;
    role: "admin" | "member";
  } | null>(null);

  // Isolated read-only synthetic demo mode (never writes to Supabase or exposes real rooms)
  const [demoState, setDemoState] = useState<AppState | null>(null);

  const [view, setView] = useState<"ai" | "setup" | "hub">("hub");
  const [newlyCreated, setNewlyCreated] = useState(false);
  const [hubToast, setHubToast] = useState<{ message: string; tone?: "ok" | "warn" } | null>(null);
  const selfDeletingRoomRef = useRef<string | null>(null);
  const [pendingInvite, setPendingInvite] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    const params = new URLSearchParams(window.location.search);
    const urlInvite = params.get("invite");
    if (urlInvite) {
      const token = extractInviteToken(urlInvite);
      if (token) return token;
    }
    return readPendingInvite();
  });

  // 1. Persist ?invite=<token> in sessionStorage across auth/email redirects
  useEffect(() => {
    if (!mounted) return;
    if (pendingInvite) {
      stashPendingInvite(pendingInvite);
    }
  }, [mounted, pendingInvite]);

  // 2. Restore & subscribe to Supabase Auth session across page refreshes
  useEffect(() => {
    if (!mounted || !supabase) return;

    let cancelled = false;
    void supabase.auth.getSession().then(({ data }) => {
      if (cancelled) return;
      setAuthSession(data.session ?? null);
      setAuthReady(true);
    });

    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (cancelled) return;
      if (event === "PASSWORD_RECOVERY") {
        setRecoveryMode(true);
      }
      setAuthSession(nextSession ?? null);
      if (event === "SIGNED_OUT") {
        setProfile(null);
        setMyRooms([]);
        setActiveMembership(null);
        setLocalSession(null);
        setState(null, { pushRemote: false });
        setSyncStatus("offline");
        setView("hub");
      }
    });

    return () => {
      cancelled = true;
      listener.subscription.unsubscribe();
    };
  }, [mounted]);

  // 3. When authenticated, load profile & authorized rooms (and auto-restore last authorized room if no pending invite)
  const refreshUserRooms = useCallback(async (userId: string) => {
    const res = await listMyRooms();
    setMyRooms(res.rooms);
    return res.rooms.filter((r) => Boolean(r.roomCode) && Boolean(userId));
  }, []);

  useEffect(() => {
    const user = authSession?.user;
    if (!mounted || !user) return;
    let cancelled = false;

    void (async () => {
      const prof = await fetchOrCreateProfile(user);
      if (cancelled) return;
      setProfile(prof);
      setDemoState(null);

      const rooms = await refreshUserRooms(user.id);
      if (cancelled) return;

      // If user arrived via an invite link, bring them straight to RoomHub Join panel
      if (readPendingInvite()) {
        setView("hub");
        return;
      }

      // Restore previously selected room ONLY if user still has verified membership in it
      const preferredCode = localRoomPref?.roomCode;
      const target =
        (preferredCode ? rooms.find((r) => r.roomCode === preferredCode) : null) ??
        (rooms.length === 1 ? rooms[0] : null);

      if (target) {
        const remote = await fetchRoomByCode(target.roomCode);
        if (cancelled) return;
        if (remote) {
          setState(remote, { pushRemote: false });
          setLocalSession({ roomCode: target.roomCode, activeMemberId: target.memberId });
          setActiveMembership({
            roomCode: target.roomCode,
            memberId: target.memberId,
            role: target.role,
          });
          setView("ai");
          return;
        }
      }

      setView("hub");
    })();

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted, authSession?.user?.id]);

  // 4. Subscribe to Supabase Realtime for the currently authorized room
  const activeRoomCode = activeMembership?.roomCode ?? null;
  useEffect(() => {
    if (!mounted || !authSession?.user || !activeRoomCode) {
      setSyncStatus("offline");
      return;
    }

    let cancelled = false;
    void fetchRoomByCode(activeRoomCode).then((remote) => {
      if (cancelled || !remote) return;
      const cur = getSnapshot();
      if (!cur || cur.roomCode !== activeRoomCode) {
        setState(remote, { pushRemote: false });
      } else {
        applyIncomingRemoteState(remote);
      }
    });

    // Also refresh trusted role from public.room_members so admin transfers reflect immediately
    void fetchRoomMemberships(activeRoomCode).then((rows) => {
      if (cancelled) return;
      const mine = rows.find((r) => r.user_id === authSession.user.id);
      if (mine) {
        setActiveMembership({
          roomCode: mine.room_code,
          memberId: mine.member_id,
          role: mine.role,
        });
      }
    });

    const unsubscribe = subscribeToRoomRealtime(activeRoomCode, () => {
      if (cancelled) return;
      if (selfDeletingRoomRef.current === activeRoomCode) return;
      setActiveMembership(null);
      setLocalSession(null);
      setState(null, { pushRemote: false });
      setSyncStatus("offline");
      setNewlyCreated(false);
      closeTutorialWithoutComplete();
      setHubToast({
        message: tr(getLang(), "Kamar ini dihapus oleh Admin", "This room was deleted by the Admin"),
        tone: "warn",
      });
      if (authSession?.user) {
        void refreshUserRooms(authSession.user.id);
      }
      setView("hub");
    });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [mounted, authSession?.user, activeRoomCode, refreshUserRooms]);

  // Switch cleanly between SetupScreen and AIScreen as the guided tutorial steps progress
  useEffect(() => {
    const step = getCurrentTutorialStep(tutorial);
    if (!step) return;
    if (view === "hub") return;
    if (step.screen !== view) {
      const raf = window.requestAnimationFrame(() => setView(step.screen));
      return () => window.cancelAnimationFrame(raf);
    }
  }, [tutorial, view]);

  useEffect(() => {
    if (!hubToast) return;
    const id = window.setTimeout(() => setHubToast(null), 6000);
    return () => window.clearTimeout(id);
  }, [hubToast]);

  function handleEnterRoom(
    room: AppState,
    memberId: string,
    role: "admin" | "member",
    opts?: { newlyCreated?: boolean },
  ) {
    setDemoState(null);
    setPendingInvite(null);
    setHubToast(null);
    selfDeletingRoomRef.current = null;
    setState(room, { pushRemote: false });
    setLocalSession({ roomCode: room.roomCode, activeMemberId: memberId });
    setActiveMembership({ roomCode: room.roomCode, memberId, role });
    if (authSession?.user) {
      void refreshUserRooms(authSession.user.id);
    }
    if (opts?.newlyCreated) {
      setNewlyCreated(true);
      setView("setup");
      const uid = authSession?.user?.id ?? profile?.id ?? null;
      if (uid && !isTutorialDone(uid)) {
        startTutorial(uid);
      }
    } else {
      setNewlyCreated(false);
      setView("ai");
    }
  }

  async function handleSwitchRoom(roomCode: string) {
    if (!authSession?.user) return;
    const match = myRooms.find((r) => r.roomCode === roomCode);
    if (!match) return;
    const remote = await fetchRoomByCode(match.roomCode);
    if (!remote) return;
    handleEnterRoom(remote, match.memberId, match.role);
  }

  async function handleUpdateProfileName(newName: string): Promise<{ ok: boolean; error?: string }> {
    if (!profile) return { ok: false, error: "Profil tidak tersedia." };
    const res = await updateOwnDisplayName(profile.id, newName);
    if (!res.ok) return { ok: false, error: res.error };
    const nextProfile: UserProfile = { ...profile, displayName: res.displayName };
    setProfile(nextProfile);
    // Keep own member display name synced in the active room state (never changing anyone else's profile)
    if (activeMembership) {
      updateState((s) => ({
        ...s,
        members: s.members.map((m) =>
          m.id === activeMembership.memberId ? { ...m, name: res.displayName } : m,
        ),
      }));
    }
    return { ok: true };
  }

  async function handleSignOut() {
    closeTutorialWithoutComplete();
    await signOutAccount();
    setDemoState(null);
    setActiveMembership(null);
    setProfile(null);
    setMyRooms([]);
    setLocalSession(null);
    setState(null, { pushRemote: false });
    setSyncStatus("offline");
    setNewlyCreated(false);
    setView("hub");
  }

  function handleOpenReadOnlyDemo() {
    setDemoState(createDemoState());
    setView("ai");
  }

  function handleExitReadOnlyDemo() {
    closeTutorialWithoutComplete();
    setDemoState(null);
    setView("hub");
  }

  if (!mounted || !authReady) {
    return <div className="h-dvh app-canvas" />;
  }

  // Isolated read-only public demo preview (synthetic data, never synced to Supabase, zero impersonation)
  if (!authSession && demoState) {
    const demoMemberId = demoState.members[0]?.id ?? null;
    if (view === "setup") {
      return (
        <>
          <SetupScreen
            state={demoState}
            activeMemberId={demoMemberId}
            userId="demo-visitor"
            memberRole="member"
            isReadOnlyDemo
            isOnboarding={false}
            initialTab="umum"
            onDone={() => setView("ai")}
            onGoHome={handleExitReadOnlyDemo}
          />
          <TutorialOverlay />
        </>
      );
    }
    return (
      <>
        <AIScreen
          state={demoState}
          activeMemberId={demoMemberId}
          memberRole="member"
          userProfile={{ id: "demo-visitor", email: "demo@sekamar.app", displayName: tr(lang, "Pengunjung Demo", "Demo Visitor") }}
          myRooms={[]}
          isReadOnlyDemo
          onSwitchRoom={() => {}}
          onOpenRoomHub={handleExitReadOnlyDemo}
          onUpdateProfileName={async () => ({ ok: false, error: tr(lang, "Mode Demo hanya lihat.", "Demo mode is read-only.") })}
          onOpenSettings={() => setView("setup")}
          onSignOut={handleExitReadOnlyDemo}
        />
        <TutorialOverlay />
      </>
    );
  }

  // Password recovery flow OR Unauthenticated -> AuthScreen
  if (!authSession || recoveryMode) {
    return (
      <AuthScreen
        initialMode={recoveryMode ? "reset_password" : "signin"}
        hasPendingInvite={Boolean(pendingInvite)}
        onPasswordRecovered={() => {
          setRecoveryMode(false);
          setView("hub");
        }}
        onOpenReadOnlyDemo={handleOpenReadOnlyDemo}
      />
    );
  }

  // Authenticated, waiting for profile hydration
  if (!profile) {
    return (
      <div className="app-canvas flex h-dvh items-center justify-center">
        <p className="text-sm text-muted">{tr(lang, "Memuat profil akun...", "Loading account profile...")}</p>
      </div>
    );
  }

  // Authenticated Room Hub (Create Room, Join Room via private invite, or select an authorized room)
  if (view === "hub" || !activeMembership || !state || state.roomCode !== activeMembership.roomCode) {
    return (
      <RoomHubScreen
        profile={profile}
        initialInviteToken={pendingInvite}
        toast={hubToast}
        onDismissToast={() => setHubToast(null)}
        onProfileUpdated={setProfile}
        onEnterRoom={handleEnterRoom}
        onSignOut={() => void handleSignOut()}
      />
    );
  }

  if (view === "setup") {
    return (
      <>
        <SetupScreen
          state={state}
          activeMemberId={activeMembership.memberId}
          userId={profile.id}
          memberRole={activeMembership.role}
          isOnboarding={false}
          initialTab={newlyCreated ? "tugas" : "umum"}
          createdBanner={newlyCreated}
          onDone={() => {
            setNewlyCreated(false);
            setView("ai");
          }}
          onGoHome={() => {
            setNewlyCreated(false);
            closeTutorialWithoutComplete();
            setView("hub");
          }}
          onBeforeDeleteRoom={(roomCode) => {
            selfDeletingRoomRef.current = roomCode;
          }}
          onDeleteRoomCancel={() => {
            selfDeletingRoomRef.current = null;
          }}
          onDeleteRoomSuccess={() => {
            closeTutorialWithoutComplete();
            setActiveMembership(null);
            setLocalSession(null);
            setState(null, { pushRemote: false });
            setSyncStatus("offline");
            setNewlyCreated(false);
            setHubToast({
              message: tr(getLang(), "Kamar berhasil dihapus.", "Room deleted successfully."),
              tone: "ok",
            });
            if (authSession?.user) {
              void refreshUserRooms(authSession.user.id);
            }
            setView("hub");
          }}
        />
        <TutorialOverlay />
      </>
    );
  }

  return (
    <>
      <AIScreen
        state={state}
        activeMemberId={activeMembership.memberId}
        memberRole={activeMembership.role}
        userProfile={profile}
        myRooms={myRooms}
        onSwitchRoom={(code) => void handleSwitchRoom(code)}
        onOpenRoomHub={() => {
          closeTutorialWithoutComplete();
          if (authSession.user) void refreshUserRooms(authSession.user.id);
          setView("hub");
        }}
        onUpdateProfileName={handleUpdateProfileName}
        onOpenSettings={() => {
          setNewlyCreated(false);
          setView("setup");
        }}
        onSignOut={() => void handleSignOut()}
      />
      <TutorialOverlay />
    </>
  );
}
