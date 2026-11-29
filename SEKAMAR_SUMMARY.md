# Sekamar — Factual Codebase Summary

> Generated from a direct inspection of `C:\New Hackathon Projectt\sekamar` (excluding `node_modules`, `.next`, `.git`, and `.env.local`). Everything below reflects only what is actually implemented in the current repository.

---

## 1. Project Identity & Overview

- **Exact Project Name:** `sekamar` (`package.json` `"name": "sekamar"`, `"version": "0.1.0"`); UI & PWA title: **Sekamar** (`app/layout.tsx`, `public/manifest.json`).
- **Purpose:** Roommate household coordinator ("Koordinator giliran tugas, bukti transaksi, dan sejarah kamar") for managing rotating chores, recurring tasks, shared purchase turns, transaction proof/receipt verification, monthly room budgets, optional split bills (*Patungan*), and a shared room AI chat assistant.
- **Target Users:** Roommates living in shared housing in Indonesia — explicitly modeled by `RoomType = "Asrama" | "Kost" | "Kontrakan" | "Apartemen"` (`lib/types.ts`).
- **Languages Supported in the UI:** **Bahasa Indonesia only** (`<html lang="id">` in `app/layout.tsx`, all UI copy, Indonesian date/currency formatting `Rp`, Indonesian Web Speech API `id-ID` TTS/STT, and Indonesian AI system prompts). No English/i18n switcher exists.

---

## 2. Implemented Features & User Flows

### Routes in `app/`

Sekamar is a single-page App Router application with four server-side API route handlers:

| Route | Type | Purpose |
|---|---|---|
| `/` (`app/page.tsx`) | Client-rendered SPA | Switches between three screens based on local session and local `view` state: **EntryScreen** (room access gate), **AIScreen** (main chat + sidebar + modals), and **SetupScreen** (*Pengaturan Kamar*). |
| `POST /api/chat` (`app/api/chat/route.ts`) | API Route | Conversational Indonesian room assistant powered by Groq with a deterministic WIB (`Asia/Jakarta`) 14-day schedule & monthly stats snapshot; returns `{ reply, action }`. |
| `POST /api/generate-setup` (`app/api/generate-setup/route.ts`) | API Route | Natural-language Indonesian task/rule generator for *Pengaturan Kamar* → *Tugas & Giliran* (`Mode AI`), with fair staggered turn distribution across active roommates. |
| `POST /api/verify-receipt` (`app/api/verify-receipt/route.ts`) | API Route | Groq Vision receipt/QRIS proof verifier (`qwen/qwen3.8-27b`); validates whether an uploaded image is a real Indonesian payment proof and extracts `amount`, `merchant`, `itemGuess`, and `summary`. |
| `POST /api/verify-qris` (`app/api/verify-qris/route.ts`) | API Route | Lightweight structural validator for uploaded member QRIS card images (checks MIME data URL prefix, max payload size `400_000` chars, SHA-256 hex hash format, and non-empty `memberName`). |

### User Roles & Actual Permissions in Code

There are **two** roles implemented in code (no student/warden/maintenance/landlord roles exist):

1. **Admin Kamar** (`activeMemberId === state.adminMemberId`, assigned initially to the room creator `members[0]`):
   - Can edit room settings (*Pengaturan Kamar*: room name, room type, daily reminder time, room password, transaction proof requirement toggle, patungan transfer proof toggle).
   - Can add/rename/remove roommates (cannot delete the current Admin or any roommate with existing *Sejarah* entries), toggle any roommate's *Sedang Pergi* (away) status, upload/replace/delete any roommate's QRIS image, pick each roommate's optional display name color, and transfer the Admin role (*Jadikan Admin*).
   - Can configure tasks via **Mode AI** or **Manual** (add/edit/delete tasks, reorder rotation queues, set cost/category).
   - Can enable/disable and edit the monthly budget cap.
   - Can mark any roommate's task complete, swap any roommate's turn, cancel (*Batalkan*) any entry in *Sejarah*, clear room chat (*Bersihkan Chat*), and reset the room to demo data (*Reset Demo*).
   - **No proof bypass:** When `requireTransactionProof` is enabled, Admin must also upload and verify a receipt/QRIS photo for paid tasks and paid expenses.

2. **Penghuni (Regular Roommate)** (`activeMemberId !== state.adminMemberId`):
   - Can view *Pengaturan Kamar* in read-only mode (inputs/toggles disabled; Admin-only banner shown; room password masked/hidden).
   - Can chat with Sekamar AI, switch active local profile (*RoommateSwitcher*), view *Giliran Hari Ini*, *Sejarah Kamar*, *Kalender*, *Patungan*, and *Budget* spending charts, and send WhatsApp reminders (`wa.me` deep links / copy text).
   - Can complete (`Selesai` / `Unggah Bukti`) or swap (`Tukar`) **only tasks currently assigned to themselves**.
   - Can log activities (*Catat Aktivitas*) only under their own name (`paidBy` dropdown is locked to `activeMemberId`) and cancel (*Batalkan*) **only their own** *Sejarah* entries.
   - Can toggle their own *Sedang Pergi* status via AI chat (`TOGGLE_AWAY`) and adjust local accessibility/theme preferences.

### Core User Workflows

1. **Room Access & Onboarding (`components/EntryScreen.tsx`, `app/page.tsx`):**
   - **Masuk Kamar:** Enter room name (normalized to slug `roomCode`, e.g., `kos-melati-2b`) + plaintext room password → fetches from Supabase `public.rooms` (falls back to local storage if matching `roomCode`) → verifies password → user picks their roommate name (*Pilih Namamu*) → enters `AIScreen`.
   - **Buat Kamar:** Enter room name, password (min 4 chars), Admin name, and comma-separated roommates → checks `roomCode` uniqueness on Supabase → creates room (`budget: 100000`, `requireTransactionProof: true`, `budgetEnabled: true`) → upserts to Supabase → automatically opens `SetupScreen` on the *Tugas & Giliran* tab (`Mode AI` default) with a one-time creation banner.
   - **Coba Kamar Demo:** Loads or seeds shared demo room `kos-melati-2b` (*Kos Melati 2B*, 4 members, 4 chores, 3 sample expenses) and lands directly on `AIScreen`.
2. **Task Rotation & Turn Management (`lib/rotation.ts`, `lib/actions.ts`, `components/Modals.tsx`, `components/SwapTurnDropdown.tsx`):**
   - Three task modes:
     - `shift` (**Piket Bergilir**): Time-based continuous rotation for `durationDays` days; advances automatically when the period ends; supports `Tukar` (current-period `periodOverride`), no manual `Selesai` button.
     - `interval` (**Tugas Rutin**): Due every `intervalDays` days from `lastDoneAt`; advances to next active (non-away) member upon completion.
     - `event` (**Giliran Beli**): On-demand purchase turn (e.g., *Isi Galon*, *Token Listrik*); advances upon completion.
   - Free tasks (`cost === 0`) complete in 1 click (`Selesai`); paid tasks (`cost > 0`) show `Unggah Bukti` and open `ConfirmPaidChoreModal` with Groq Vision receipt verification.
   - Marking a member *Sedang Pergi* (`away: true`) automatically skips them in effective turn resolution and reassigns active turns.
3. **AI Chat & Direct Receipt Upload (`components/AIScreen.tsx`, `components/ChatPanel.tsx`, `app/api/chat/route.ts`):**
   - Top of chat shows a locally computed personalized **Opening Sitrep Card** with active user's turns, quick-reply buttons, and a 1-tap `Ingatkan lewat WA` room briefing button.
   - Shared room chat feed supports text, Indonesian speech-to-text (mic button), text-to-speech playback per AI card, and paperclip receipt upload (with or without text).
   - Photo-only uploads run Groq Vision OCR and auto-match active paid tasks by keyword/nominal; if ambiguous, the assistant lists open paid tasks and asks which task it belongs to.
   - Structured AI actions (`COMPLETE_TASK`, `LOG_EXPENSE`, `SWAP_TURN`, `TOGGLE_AWAY`, `OPEN_MODAL`) are enforced by client-side guardrails before mutating state.
4. **Activity Log, Receipts & Undo (`components/Modals.tsx`, `components/ProofUI.tsx`, `components/CalendarModal.tsx`):**
   - *Catat Aktivitas* (`ManualModal`) records expenses or free chores, optional *Patungan* split, and receipt photo upload + OCR.
   - *Sejarah Kamar* lists all entries with clickable `Lihat Bukti` thumbnails opening `ProofLightbox` (photo, title, nominal, uploader, timestamp, AI verification status), 1-click `Batalkan` undo (reverts task assignee/`lastDoneAt` when applicable), and WhatsApp summary copy.
   - *Kalender* (`CalendarModal`) renders a monthly calendar showing green dots (past/today *Sejarah* logs) and blue dots (projected future shift handoffs & interval due dates) with per-day inspection.
5. **Budget & Interactive Spending Chart (`components/AIScreen.tsx`, `components/ChatCards.tsx`):**
   - Clicking the sidebar `Budget` button or *Sejarah Kamar*'s monthly total card inserts an AI spending analysis message with a pure-SVG interactive Donut/Pie chart (`Per Kategori` | `Per Penghuni`) computed deterministically from current-month expenses.
6. **Optional Split Bills (*Patungan*) (`lib/patungan.ts`, `components/Modals.tsx`):**
   - Opt-in per expense; divides evenly across selected participants (payer's share starts `Lunas`); displays payer's QRIS image and optional proof upload when settling shares.
7. **WhatsApp Reminders (`lib/share.ts`):**
   - No push/SMS/email notification backend exists. Notifications are manual via `https://wa.me/?text=...` deep links and clipboard copy buttons (per-task `Ingatkan WA` in *Giliran Hari Ini*, room-wide `Kirim Ringkasan ke WA` / `Ingatkan lewat WA`, and copy buttons in *Sejarah* / *Patungan*).
8. **Accessibility & Theme (`lib/a11y.ts`, `components/A11yMenu.tsx`, `app/globals.css`):**
   - Dark Mode (default) and Light Mode toggle (`sekamar:theme`), Text Scale (`100%` / `115%` / `128%`), High Contrast mode, Reduced Motion toggle, and Indonesian TTS (`speechSynthesis`, including optional auto-speak).

---

## 3. Tech Stack

- **Framework & Runtime:** Next.js `16.4.6` (App Router, Turbopack, `cacheComponents: true`, `partialPrefetching: true`), React `19.3.0`, React DOM `19.3.0`, TypeScript `^5` (`strict: true`).
- **Styling & UI Libraries:** Tailwind CSS `4.3.3` (`@tailwindcss/turbopack`), custom CSS tokens/themes in `app/globals.css`, `lucide-react` `^1.82.0` for icons, Google Fonts `Inter` & `JetBrains_Mono` via `next/font/google`. No component library (no shadcn/MUI/Chakra) and no chart library (pure inline SVG).
- **State & Routing:** Single route (`/`) with React state + custom `useSyncExternalStore` stores in `lib/storage.ts` and `lib/a11y.ts` + browser `BroadcastChannel` (`sekamar-room-sync`) and `window.addEventListener("storage")` for same-browser multi-tab sync. No Redux/Zustand/React Router.
- **Database & Realtime:** Supabase (`@supabase/supabase-js` `^2.119.2`) via browser anon client (`lib/supabase.ts`, `lib/roomSync.ts`) using Postgres table `public.rooms` and Supabase Realtime `postgres_changes`. No Prisma or other ORM.
- **Authentication:** Custom lightweight room-name + shared room-password gate (`EntryScreen.tsx`) with local roommate profile selection (`sekamar_session_v1` in `localStorage`). No Supabase Auth, OAuth, JWT, or user accounts.
- **Storage:**
  - Remote: Full room state JSONB blob (including base64-encoded compressed receipt & QRIS images) stored in Supabase `public.rooms.state`.
  - Local: Browser `localStorage` keys `sekamar_room_state_v5`, `sekamar_session_v1`, `sekamar:theme`, `sekamar:a11y`. No Supabase Storage buckets or S3.
- **External APIs:**
  - **Groq OpenAI-compatible REST API** (`https://api.groq.com/openai/v1/chat/completions` & `/openai/v1/models`) called server-side via native `fetch` (`lib/groq-client.ts`, `app/api/verify-receipt/route.ts`):
    - Text chat & setup primary model: `openai/gpt-oss-120b` with 429 retry-after backoff and lazy live model discovery fallback from `/openai/v1/models` (cached 30 min).
    - Receipt vision OCR model: `qwen/qwen3.8-27b`.
  - **WhatsApp Deep Links:** Client-side `https://wa.me/?text=...` links (no WhatsApp Business API).
  - **Browser Web APIs:** HTML5 `<canvas>` (image compression), Web Crypto API (`crypto.subtle.digest("SHA-256")`), Web Speech API (`speechSynthesis`, `SpeechRecognition` / `webkitSpeechRecognition`), Clipboard API.
- **Tooling:** ESLint `^9` with `eslint-config-next` `16.4.6`.

---

## 4. Data Models & Storage

### Persistence Architecture

The app uses **both** a real Supabase PostgreSQL database (`public.rooms`) with Realtime subscriptions **and** browser `localStorage` as an offline/optimistic cache, plus a deterministic seed generator (`lib/demo.ts`) for the demo room `kos-melati-2b`.

### Supabase Database Table (`public.rooms`)

Accessed in `lib/roomSync.ts` and `lib/storage.ts`:

| Column | Type (inferred from queries) | Purpose |
|---|---|---|
| `code` | `text` (Primary Key / `onConflict: "code"`) | Normalized slug of room name (e.g., `kos-melati-2b`). |
| `state` | `jsonb` | Entire `AppState` object serialized as JSON (chat capped to latest 80 messages). |
| `updated_at` | `timestamptz` (ISO string written on upsert) | Last write timestamp. |

### TypeScript Data Schema (`lib/types.ts`)

- **`AppState` / `RoomState`:**
  - `version: 5`
  - `roomCode: string`
  - `roomPassword: string`
  - `stateVersion: number` (monotonically incremented per local mutation; incoming Realtime updates are applied only if `incoming.stateVersion > current.stateVersion`)
  - `adminMemberId: string`
  - `room: RoomSettings`
  - `members: Member[]`
  - `chores: Chore[]`
  - `expenses: Expense[]`
  - `chatMessages: ChatMessage[]` (trimmed to last 80)
  - `isDemo: boolean`
- **`RoomSettings`:** `name: string`, `type: "Asrama" | "Kost" | "Kontrakan" | "Apartemen"`, `budget: number` (default `100000`), `reminderTime: string` (default `"07:00"`), `requireProof: boolean` (for *Patungan*), `requireTransactionProof: boolean` (default `true`), `budgetEnabled: boolean` (default `true`).
- **`Member`:** `id: string`, `name: string`, `away: boolean`, `qris: Qris | null`, `color?: "emerald" | "sky" | "violet" | "amber" | "rose" | "cyan" | "orange"`.
- **`Qris`:** `image: string` (base64 JPEG/SVG data URL), `accountName: string`, `hash: string`, `verified: boolean`.
- **`Chore`:** `id: string`, `name: string`, `mode: "shift" | "interval" | "event"`, `rotationOrder: string[]`, `durationDays: number`, `periodStartDate: string` (`YYYY-MM-DD`), `periodOverride?: { periodIndex: number; memberId: string }`, `intervalDays: number`, `lastDoneAt?: string` (`YYYY-MM-DD`), `currentAssigneeId: string`, `cost: number`, `category: "Listrik" | "Air" | "Pangan" | "Kebersihan" | "Lainnya"`, `isPatungan: boolean`.
- **`Expense`:** `id: string`, `title: string`, `category: Category`, `amount: number`, `paidBy: string`, `isPatungan: boolean`, `shares?: PatunganShare[]`, `choreId?: string`, `choreAction?: "interval_done" | "event_done"`, `previousAssigneeId?: string`, `previousLastDoneAt?: string`, `createdAt: number`, `cancelled: boolean`, `receipt?: ProofMeta`, `proofImageUrl?: string`, `proofImage?: string` (legacy alias hydrated into `proofImageUrl`), `ocrSummary?: string`.
- **`PatunganShare`:** `memberId: string`, `amount: number`, `paid: boolean`, `paidAt?: number`, `proof?: ProofMeta`.
- **`ProofMeta`:** `fileName: string`, `size: number`, `type: string`, `hash: string` (SHA-256 hex).
- **`ChatMessage`:** `id: string`, `senderType: "user" | "assistant" | "system"`, `senderMemberId?: string`, `senderName?: string`, `content: string`, `proofImageUrl?: string`, `proofImage?: string`, `ocrSummary?: string`, `card?: ChatCard`, `createdAt: string` (ISO).
- **`ChatCard` (union):** `entry` | `budget` | `budget_chart` | `reminder` | `chores` | `sejarah` | `patungan` | `manual_cta` | `calendar_cta`.
- **`LocalSession` (`sekamar_session_v1`, device-local only):** `roomCode: string`, `activeMemberId: string`.
- **`A11yPrefs` (`sekamar:a11y`, device-local only):** `textScale: "normal" | "large" | "extra"`, `highContrast: boolean`, `reduceMotion: boolean`, `autoSpeak: boolean`.

---

## 5. Completion Status (Working vs. Mocked/Stubbed)

### Wired to Real Persistence / APIs (Working)

- **Supabase CRUD & Realtime Sync:** Room creation, lookup, state upserts, and live `postgres_changes` syncing across devices (`lib/roomSync.ts`, `lib/storage.ts`, `app/page.tsx`), with graceful local-only fallback when Supabase env vars are absent.
- **Groq AI Chat (`/api/chat`):** Real Groq API calls with deterministic WIB 14-day schedule projection, member monthly stats, 429 backoff/retry, live model fallback discovery, and structured action execution (`COMPLETE_TASK`, `LOG_EXPENSE`, `SWAP_TURN`, `TOGGLE_AWAY`, `OPEN_MODAL`).
- **Groq AI Setup Generator (`/api/generate-setup`):** Real Groq API calls converting natural Indonesian room plans into normalized tasks with fair staggered turns, optional budget/proof settings, clarification follow-ups, and apply/edit flows.
- **Groq Vision Receipt OCR (`/api/verify-receipt`):** Real Groq Vision (`qwen/qwen3.8-27b`) verification returning valid/invalid status, extracted Rupiah nominal, merchant/item guess, and Indonesian summary; rejects unreadable/non-receipt images instead of approving blindly.
- **Client-Side Image Compression & Lightbox:** HTML5 `<canvas>` resizing (`720px` JPEG 0.65 for receipts, `360px` JPEG 0.72 for QRIS) + SHA-256 hashing + `ProofLightbox` inspection across *Sejarah*, *Kalender*, and Chat.
- **Task Rotation, Calendar Projection, Budget Donut Chart, Patungan, Per-Member Colors, Accessibility & WhatsApp Links:** Fully implemented client-side logic and UI.

### Mocked, Placeholder, Stubbed, or Unused

- **Demo Room QRIS Cards (`lib/demo.ts`):** `makeQrisSvg()` generates decorative non-scannable sample QRIS SVGs labeled `"Contoh Kartu"` for the 4 demo members (*Kelana*, *Satria*, *Wildan*, *Bagas*).
- **QRIS Verification Endpoint (`/api/verify-qris`):** Does **not** decode QR payloads or verify real Indonesian QRIS EMVCo strings/bank accounts — it only validates base64 image MIME prefix, `< 400_000` char length, SHA-256 hex format, and echoes back `memberName` as `accountName`.
- **Daily Reminder Time (`room.reminderTime`, e.g., `07:00`):** Stored in room settings and editable in *Pengaturan Kamar* → *Umum*, but **no scheduled/cron/push/browser notification trigger** reads or fires reminders at that time.
- **Unused Legacy Modules:**
  - `respond()` in `lib/assistant.ts` (456-line local rule-based chat engine) is no longer called anywhere (`AIScreen.tsx` imports only `guessCategory` from `lib/assistant.ts`).
  - `lib/reminders.ts` (`buildReminders`) is only imported by the unused `respond()` function in `lib/assistant.ts`.
  - `formatGiliranWhatsApp()` in `lib/share.ts` is exported but superseded by `formatDailyBriefingWhatsApp()`.
  - `README.md` is still the stock `create-next-app` boilerplate.

---

## 6. Security & Privacy Controls

### Implemented Controls

- **Server-Side API Key Isolation:** `GROQ_API_KEY` is accessed strictly inside Next.js App Router API routes (`app/api/chat/route.ts`, `app/api/generate-setup/route.ts`, `app/api/verify-receipt/route.ts`) and never exposed to client bundles.
- **Client-Side Role & Action Guardrails:**
  - UI controls in `SetupScreen.tsx`, `AIScreen.tsx`, `Modals.tsx`, and `ChatCards.tsx` gate room settings, password viewing/editing, Admin transfer, chat clearing, demo reset, cross-member task actions, and cross-member *Sejarah* cancellations on `activeMemberId === state.adminMemberId`.
  - Proof enforcement (`requireTransactionProof`) is checked on both UI buttons/modals and AI action execution (`AIScreen.tsx`), applying equally to Admin and regular roommates.
- **Input & File Validation:**
  - API routes validate request JSON structure, required fields, image `data:image/` prefixes, and sanitize/clamp AI-returned enums (`ChoreMode`, `Category`, `ChatAction["type"]`, modal names, day counts `1..365`, positive integer Rupiah amounts).
  - `/api/verify-qris` caps image payload size at `400_000` characters and verifies SHA-256 hex format.
  - Uploaded images are re-encoded onto an offscreen `<canvas>` as JPEG on the client (`lib/image.ts`), stripping original file metadata/EXIF.
- **XSS Handling:** Chat messages are rendered via a custom React tokenizer (`components/RichText.tsx`) rather than `dangerouslySetInnerHTML` (the only `dangerouslySetInnerHTML` in the codebase is the static theme/a11y boot script in `app/layout.tsx`).

### Notable Security / Privacy Limitations Present in Current Code

- **Plaintext Shared Room Passwords in Synced State:** `roomPassword` is stored in plaintext inside `public.rooms.state` (JSONB) and fetched directly to the browser by `fetchRoomByCode()` before comparing `room.roomPassword !== joinPass` on the client (`EntryScreen.tsx`). Anyone querying Supabase directly with the public anon key can read `roomPassword` and all room state/receipt images.
- **Client-Side Identity Switching Without Per-User Auth:** Any member inside a room can switch to any other member (including the Admin) via `RoommateSwitcher` (`AIScreen.tsx`) with no per-user authentication, and Supabase writes use the public anon key without server-side session/role enforcement.
- **No Rate Limiting or Auth on API Routes:** `/api/chat`, `/api/generate-setup`, `/api/verify-receipt`, and `/api/verify-qris` accept unauthenticated `POST` requests without server-side rate limiting.
- **Base64 Images in JSONB & `localStorage`:** All receipt photos and QRIS images are embedded inside `AppState` JSONB and synced to every roommate's browser `localStorage` (caught via `QuotaExceededError` alert in `lib/storage.ts`, with no server-side eviction or object storage).

---

## 7. Known Gaps / Remaining Work

- **`TODO` / `FIXME` / `HACK` Comments:** **None found** across `app/`, `components/`, `lib/`, or root config/markdown files.
- **Incomplete / Unused Code & Docs:**
  - `README.md` is still the default `create-next-app` template rather than Sekamar documentation.
  - Dead/unreferenced code remains in `lib/assistant.ts` (`respond`, `parseAmount`), `lib/reminders.ts` (`buildReminders`), and `lib/share.ts` (`formatGiliranWhatsApp`), and an outdated JSDoc comment in `AIScreen.tsx` still mentions `"fallback to local assistant"`.
- **Functional & Edge-Case Gaps Visible in Code:**
  - `room.reminderTime` has a UI time picker in *Pengaturan Kamar* → *Umum* but no background scheduler or browser/push notification delivery.
  - `stateVersion` conflict resolution (`incoming.stateVersion <= cur.stateVersion` ignored in `lib/storage.ts`) is optimistic last-writer-wins; concurrent edits from two devices with the same `stateVersion` can silently drop one device's update.
  - `pushToSupabase()` in `lib/storage.ts` logs upsert failures only to `console.warn` without surfacing a visible retry/error toast to the user.
  - No automated unit, integration, or E2E test suite exists (`package.json` has only `dev`, `build`, `start`, and `lint` scripts).
  - `/api/verify-qris` does not perform real QR code / EMVCo QRIS decoding.
  - `AppState` JSONB growth: `chatMessages` is capped at 80 entries, but `expenses` (including embedded base64 `proofImageUrl` data URLs) is unbounded, which can eventually hit browser `localStorage` quota (~5 MB) or slow down Supabase Realtime payloads.

---

## 8. Repository & Contributors

### Main Repository (`C:\New Hackathon Projectt\sekamar`)

- **Remote:** `origin` → `https://github.com/Strayfer/Sevent-Hackathon-Sekamar.git` (branch `master`).
- **Git Commit History (2 commits):**
  - **Author:** `Strayfer` (`2` commits total)
    - `7b20830` (2026-11-29) — `Add built Sekamar app`
    - `95bc579` (2026-11-27) — `Initial commit from Create Next App`

### `Sevent-Hackathon` Subfolder

- Contains only `.gitattributes` (`* text=auto`) and its own nested `.git` repository with 1 commit (`6a7f6d9` on 2026-11-29 by `Strayfer`: `Initial commit`). No documentation or source files exist inside `Sevent-Hackathon`.

### `AGENTS.md`

- Contains only the 9-line Next.js auto-generated `<!-- BEGIN:nextjs-agent-rules -->` notice reminding coding agents that Next.js 16 has breaking changes and to consult `node_modules/next/dist/docs/` before writing code.
