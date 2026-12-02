<div align="center">

<img src="./docs/sekamar-banner.png" alt="Sekamar — AI-Powered Shared Living & Responsible Consumption Coordinator" width="100%" />

<br />

<p>
  <strong>AI-powered shared living and responsible consumption web app (PWA) for dormitories, boarding rooms (<em>kos</em>), and shared apartments.</strong><br />
  <sub><em>Koordinator giliran tugas, verifikasi bukti transaksi, dan analitik konsumsi hunian bersama berbasis AI.</em></sub>
</p>

<p>
  <a href="https://sevent-hackathon-sekamar.vercel.app">
    <img src="https://img.shields.io/badge/Live_Demo-sevent--hackathon--sekamar.vercel.app-10B981?style=for-the-badge&logo=vercel&logoColor=white" alt="Live Demo" />
  </a>
  <img src="https://img.shields.io/badge/Next.js-16-000000?style=for-the-badge&logo=nextdotjs&logoColor=white" alt="Next.js 16" />
  <img src="https://img.shields.io/badge/TypeScript-5-3178C6?style=for-the-badge&logo=typescript&logoColor=white" alt="TypeScript 5" />
  <img src="https://img.shields.io/badge/Supabase-Auth_%26_Realtime-3ECF8E?style=for-the-badge&logo=supabase&logoColor=white" alt="Supabase" />
  <img src="https://img.shields.io/badge/Groq_AI-LLM_%26_Vision-F55036?style=for-the-badge&logo=lightning&logoColor=white" alt="Groq AI" />
  <img src="https://img.shields.io/badge/UN_SDG_12-Responsible_Consumption-BF8B2E?style=for-the-badge" alt="UN SDG 12" />
</p>

<p>
  <a href="https://sevent-hackathon-sekamar.vercel.app"><strong>Live Deployment</strong></a>
  &nbsp;·&nbsp;
  <a href="https://youtu.be/E5H6PRPYYfk"><strong>Video Demo</strong></a>
  &nbsp;·&nbsp;
  <a href="#fitur-utama"><strong>Fitur Utama</strong></a>
  &nbsp;·&nbsp;
  <a href="#arsitektur--tech-stack"><strong>Arsitektur</strong></a>
  &nbsp;·&nbsp;
  <a href="#struktur-direktori--quick-start"><strong>Instalasi Lokal</strong></a>
  &nbsp;·&nbsp;
  <a href="#tim-pengembang"><strong>Tim</strong></a>
</p>

</div>

---

## Latar Belakang & Keselarasan SDG 12

Di hunian bersama seperti asrama, kos, dan kontrakan, kesepakatan lisan sering kali gagal bertahan dalam rutinitas harian. Dari survei awal kami terhadap penghuni hunian bersama, **95%** tidak memiliki pencatatan pengeluaran bersama yang transparan dan **85%** pernah lupa atau melewatkan giliran tugas kamar.

**Sekamar** mengubah koordinasi hunian bersama menjadi kebiasaan harian yang adil, transparan, dan terukur—selaras dengan **UN SDG 12 (Responsible Consumption and Production)**:

- **Transparansi Utilitas & Amenitas (Target 12.2):** Memantau frekuensi isi ulang dan total belanja utilitas utama (`Air`, `Listrik`, `Amenitas`) beserta proyeksi pengeluaran akhir bulan dan batas anggaran bulanan.
- **Kesadaran Penggunaan Non-Esensial (Target 12.5):** Memisahkan kebutuhan esensial kamar dari pengeluaran tambahan melalui **Meter Penggunaan Non-Esensial** (`Hemat` vs. `Boros` bila melewati 20%) serta deteksi pembelian berulang dalam 7 hari.
- **Keadilan Beban Kerja & Pelaporan (Target 12.8):** Rotasi tugas *round-robin* otomatis bagi seluruh penghuni aktif dan **Ringkasan Utilitas & Non-Esensial** yang siap dibagikan ke grup WhatsApp.

---

## Fitur Utama

| Fitur | Ringkasan Kemampuan |
| :--- | :--- |
| **Mode AI & Rotasi Round-Robin Otomatis** | Ubah deskripsi bahasa sehari-hari menjadi jadwal tugas terstruktur (*Piket Bergilir*, *Tugas Rutin*, *Giliran Beli*) dengan pembagian giliran awal *round-robin* yang adil bagi seluruh penghuni aktif—otomatis melewati penghuni berstatus `Sedang Pergi`. |
| **Sitrep 2-Zona & Sinkronisasi Realtime** | Ringkasan harian yang memisahkan **Giliranmu** dan **Giliran Teman Sekamar**, penyelesaian tugas rutin 1 klik, pengingat WhatsApp, dan sinkronisasi lintas perangkat secara langsung via **Supabase Realtime**. |
| **Verifikasi Struk & QRIS Deterministik** | AI Vision OCR membaca struk/bukti pembayaran dan memvalidasi nominal terhadap biaya tugas secara deterministik di klien & server (toleransi ±2% / min. Rp 1.000) untuk mencegah salah unggah bukti. |
| **Analitik Konsumsi (3 Tab)** | Pelacakan Rupiah nyata pada 3 tab: **Anggaran** (proyeksi akhir bulan & donat interaktif), **Utilitas & Non-Esensial** (pemakaian `Amenitas`, `Air`, `Listrik` + **Meter Penggunaan Non-Esensial**), dan **Beban Kerja**. |
| **Asisten Chat Kontekstual & Fallback Lokal** | Asisten AI sadar jadwal 14 hari (WIB) untuk tanya giliran, catat belanja/patungan, atau cek kalender—dilengkapi *fallback* berbasis aturan lokal saat batas API tercapai serta simulasi hari **Waktu Demo** dengan animasi pembaruan jadwal. |
| **Mode Demo Juri (Offline) & Aksesibilitas** | Sandbox interaktif 1 klik (**Lihat Demo**) langsung di halaman masuk tanpa login & tanpa panggilan server, ditambah tema Terang/Gelap, dwibahasa (**ID / EN**), skala teks, TTS, dan mode Kontras Tinggi **WCAG AAA**. |

---

## Arsitektur & Tech Stack

| Lapisan | Teknologi & Implementasi |
| :--- | :--- |
| **Frontend & PWA** | **Next.js 16** (App Router, Turbopack), **React 19**, **TypeScript 5**, **Tailwind CSS 4**, `lucide-react`, Web App Manifest (`standalone`) |
| **Backend / API Routes** | Next.js Route Handlers (`/api/chat`, `/api/generate-setup`, `/api/verify-receipt`, `/api/verify-qris`) dengan validasi Bearer JWT |
| **Database, Auth & Realtime** | **Supabase** (Email Auth, PostgreSQL JSONB room state, Row Level Security, Security-Definer RPCs, undangan privat ter-hash SHA-256, Supabase Realtime) |
| **AI & Vision Pipeline** | **Groq API** (`openai/gpt-oss-120b` untuk chat/jadwal + `qwen/qwen3.8-27b` untuk OCR struk/QRIS) dengan *auto-retry* HTTP 429, *model discovery fallback*, *parser* lokal, dan *guardrail* deterministik |
| **Deployment** | **Vercel** ([sevent-hackathon-sekamar.vercel.app](https://sevent-hackathon-sekamar.vercel.app)) |

---

## Struktur Direktori & Quick Start

### Struktur Direktori

```text
.
├── app/
│   ├── api/
│   │   ├── chat/              # Asisten chat kontekstual 14-hari WIB + aksi tervalidasi
│   │   ├── generate-setup/    # Mode AI penyusun jadwal + rotasi round-robin wajib
│   │   ├── verify-qris/       # Verifikasi kartu QRIS penghuni
│   │   └── verify-receipt/    # Verifikasi foto struk/QRIS via Vision OCR
│   ├── globals.css            # Token tema Obsidian/Light, WCAG AAA, dan animasi UI
│   ├── layout.tsx             # Root layout, font Inter & JetBrains Mono, PWA metadata
│   └── page.tsx               # Orkestrator Auth, Room Hub, Mode Demo Offline, & Realtime
├── components/                # UI modular (AIScreen, SetupScreen, ChatPanel, BudgetAnalyticsModal, Modals, dll.)
├── docs/
│   └── sekamar-banner.png     # Banner hero dokumentasi
├── lib/                       # Logika inti (rotation, analytics, budget, setupParser, assistant, storage, roomSync, auth)
├── public/                    # Ikon aplikasi, logo SK, dan manifest.json
└── supabase/
    └── migrations/            # Migrasi SQL skema, RLS, guard trigger, dan RPC aman
```

### Instalasi Lokal

1. **Clone repositori dan pasang dependensi:**

   ```bash
   git clone https://github.com/Strayfer/Sevent-Hackathon-Sekamar.git
   cd Sevent-Hackathon-Sekamar
   npm install
   ```

2. **Konfigurasi variabel lingkungan:**

   Salin `.env.example` menjadi `.env.local` lalu isi dengan kredensial milikmu sendiri (jangan pernah commit `.env.local`):

   ```bash
   cp .env.example .env.local
   ```

   ```env
   NEXT_PUBLIC_SUPABASE_URL=your_supabase_project_url
   NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key
   GROQ_API_KEY=your_groq_api_key
   ```

   > **Catatan:** Untuk mode online penuh, jalankan file SQL di `supabase/migrations/` pada Supabase SQL Editor. Jika ingin langsung mencoba secara lokal tanpa konfigurasi server, klik tombol **Lihat Demo (Untuk Juri — Tanpa Login)** di halaman awal untuk menjalankan *sandbox* offline 100% di browser.

3. **Jalankan server pengembangan:**

   ```bash
   npm run dev
   ```

   Buka [http://localhost:3000](http://localhost:3000) di browser. Untuk verifikasi build produksi:

   ```bash
   npm run lint
   npm run build
   ```

---

## Tim Pengembang

<div align="center">

**Trio Tel-Asramah** — Telkom University Bandung  
*Dikembangkan untuk **SEVENT X National Competition (Software Development)***

</div>
