# Sekamar

**Sekamar** is an AI-powered shared-living coordinator for dormitories (*asrama*), boarding houses (*kost*), shared houses (*kontrakan*), and apartments. Built around **SDG 12 (Responsible Consumption and Production)** and **SDG 3 (Good Health and Well-Being)**, Sekamar helps roommates coordinate household chores fairly, prevent duplicate supply purchases, track shared spending transparently, and verify receipts with AI vision.

Built by **Trio Telyu-Aviv**.

## Features

- **Natural-Language Room Setup (AI Mode + Manual Editor):** Describe household chores, schedules, spending caps, and proof rules in everyday Indonesian or English; Sekamar generates rotating shifts, recurring intervals, and purchase turns automatically.
- **Live Daily Sitrep & Guided Onboarding:** Personalized daily turn briefing, roommate overview with WhatsApp reminder shortcuts, first-run suggestion chips, and an interactive non-blocking tutorial.
- **Conversational AI Assistant & Speech Input:** Log expenses, complete or swap turns, check schedules, toggle Away status, and query history/budget via natural chat or browser speech recognition (Groq LLM + local rule fallback).
- **AI Receipt & QRIS Verification:** Upload receipt or QRIS photos directly in chat or task completion modals for automated verification and amount extraction, stored per room with lightbox auditability. OCR amount must match the task nominal (tolerance max(Rp1.000, 2%)); mismatches block saving.
- **Split Bills (*Patungan*) & Monthly History (*Sejarah*):** Optional even bill splitting with member shares, QRIS payment modals, 1-click Undo, and WhatsApp-formatted summaries.
- **Projected Room Calendar & Always-On Konsumsi Analytics:** Visual month calendar for completed logs and upcoming task turns, plus a live sidebar donut hero card and Konsumsi tabs (*Anggaran*, *Pembelian & Limbah*, *Beban Kerja*) with an animated pure-SVG donut (`Per Kategori` / `Per Penghuni`, respects reduced motion) and optional monthly spending cap (`0` / empty = *Tanpa batas*).
- **SDG-12 Responsibility Layer:** End-of-month spending projection, factual purchase/refill event counts (galon, token, LPG, dll — not litres/kWh), rolling 7-day duplicate purchase prevention, organic/inorganic waste-segregation tracking, and one-click Responsible Consumption reports shareable to WhatsApp.
- **Supabase Auth, Private Invites & Realtime Sync:** Per-account authentication, cryptographic single/multi-use room invite links, Row Level Security (RLS), and multi-device Realtime state sync.
- **Bilingual (ID / EN) & Accessibility:** Instant Indonesian/English switching, Light/Dark themes, WCAG AAA high-contrast mode, adjustable text sizes, reduced-motion support, and read-aloud TTS.

## Tech Stack

- **Framework:** Next.js `16.4.6` (App Router, Turbopack) & React `19.3.0`
- **Language:** TypeScript `^5`
- **Styling:** Tailwind CSS `4.3.3` & Lucide React icons
- **Backend & Realtime:** Supabase (`@supabase/supabase-js` Auth, PostgreSQL JSONB + RLS + RPCs, Storage, Realtime)
- **AI Inference & Vision:** Groq API

## Environment Variables

Copy [`.env.example`](.env.example) to `.env.local` in the project root and fill in the three keys:

```env
NEXT_PUBLIC_SUPABASE_URL=your_supabase_project_url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key
GROQ_API_KEY=your_groq_api_key
```

## Local Setup

```bash
npm i
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

## Database Setup (Supabase)

Run all SQL migration files in `supabase/migrations/*.sql` in order inside the **Supabase SQL Editor**:

1. `supabase/migrations/20261129_001_auth_membership_rls.sql`
2. `supabase/migrations/20261129_002_delete_room.sql`

After running the migrations, reload the PostgREST schema cache:

```sql
notify pgrst, 'reload schema';
```

## Deploying on Vercel

1. Import the repository into Vercel and set the root directory (`sekamar` if nested, or repo root if pushed directly).
2. Add `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and `GROQ_API_KEY` in Vercel Project Environment Variables.
3. Deploy with the default Next.js build command (`npm run build`).
