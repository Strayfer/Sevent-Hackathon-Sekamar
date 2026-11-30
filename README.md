# Sekamar

AI-assisted shared living and sustainable consumption web app (PWA) for dorms, boarding houses (*kos*), and shared apartments. Built by **Trio Tel-Asramah** (Telkom University) for **SEVENT X 2026**.

- **Live App:** https://sevent-hackathon-sekamar.vercel.app
- **Demo Video:** https://youtu.be/E5H6PRPYYfk

---

## Why Sekamar?

In our initial survey of 20 shared-housing residents, **95%** had no dedicated way to track shared bills/dues and **85%** forgot their turn. Sekamar turns verbal agreements into measurable daily habits aligned with **UN SDG 12** (*Responsible Consumption & Production*):

- **Target 12.2:** Track utility refill frequency, monthly spending projections, and optional spending limits.
- **Target 12.5:** Prevent duplicate purchases (7-day warning) and log organic/inorganic waste sorting.
- **Target 12.8:** Generate shareable Responsible Consumption Reports via WhatsApp.

---

## Key Features

- **Account Auth & Room Hub:** Multi-room support, SHA-256 hashed private invite links (expiring/revocable), and admin/member role separation protected by Supabase RLS and RPCs.
- **AI & Manual Scheduling:** Describe room chores and bills in plain language to generate balanced rotations across 3 modes (*shift*, *interval*, *event*), plus an **Away** mode that skips absent members.
- **2-Zone Daily Sitrep & AI Chat:** Instant view of your tasks vs. roommates' tasks, 14-day WIB schedule Q&A, voice input (`id-ID`), WhatsApp reminders, and deterministic local fallback.
- **Receipt & QRIS Verification:** Vision OCR receipt checks with a deterministic tolerance guard (`max(Rp 1.000, 2%)`), duplicate purchase detection, and optional bill splitting.
- **Consumption Dashboard (3 Tabs):** Live SVG donut chart, monthly projection, 5-category spending breakdown, refill frequency, waste-sorting ratio, and workload fairness.
- **Inclusive UX:** Bilingual (**ID / EN**), WCAG AAA high-contrast mode, text scaling, TTS, interactive onboarding tour, and read-only demo mode.

---

## Tech Stack

- **Frontend:** Next.js 16, React 19, TypeScript 5, Tailwind CSS 4, `lucide-react`, PWA Manifest
- **Backend & Security:** Supabase (Auth, PostgreSQL, Row Level Security, 8 Security-Definer RPCs, Realtime)
- **AI & Fallbacks:** Groq API (`openai/gpt-oss-120b`, `qwen/qwen3.8-27b`) with HTTP 429 auto-retry, model discovery fallback, and local rule fallback
- **Deployment:** Vercel

---

## Local Setup

1. **Clone and install dependencies:**
   ```bash
   git clone [https://github.com/Strayfer/Sevent-Hackathon-Sekamar.git](https://github.com/Strayfer/Sevent-Hackathon-Sekamar.git)
   cd Sevent-Hackathon-Sekamar
   npm install
