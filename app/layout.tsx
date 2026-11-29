import type { Metadata, Viewport } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

const jbmono = JetBrains_Mono({
  variable: "--font-jbmono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Sekamar",
  description: "Koordinator giliran tugas, bukti transaksi, dan sejarah kamar.",
  manifest: "/manifest.json",
  icons: { icon: "/sekamar-logo.png", apple: "/sekamar-logo.png" },
  appleWebApp: {
    capable: true,
    title: "Sekamar",
    statusBarStyle: "black-translucent",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#111214" },
    { media: "(prefers-color-scheme: light)", color: "#f8f9fb" },
  ],
};

const bootScript = `try{var d=document.documentElement;var t=localStorage.getItem('sekamar:theme');d.dataset.theme=(t==='light'||t==='dark')?t:'dark';var l=localStorage.getItem('sekamar:lang');if(l==='en'||l==='id')d.lang=l;var a=JSON.parse(localStorage.getItem('sekamar:a11y')||'{}');if(a.textScale==='large'||a.textScale==='extra')d.dataset.textScale=a.textScale;if(a.highContrast)d.dataset.contrast='high';if(a.reduceMotion)d.dataset.reduceMotion='true';}catch(e){document.documentElement.dataset.theme='dark';}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html
      lang="id"
      data-theme="dark"
      suppressHydrationWarning
      className={`${inter.variable} ${jbmono.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: bootScript }} />
      </head>
      <body>{children}</body>
    </html>
  );
}
