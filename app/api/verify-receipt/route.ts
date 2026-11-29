import { NextResponse } from "next/server";
import { safeExtractJson } from "@/lib/groq-client";
import { verifyBearerUser } from "@/lib/serverAuth";
import type { VerifyReceiptResult } from "@/lib/types";

const GROQ_URL = "https://api.groq.com/openai/v1/chat/completions";

function unreadableResult(summary = "Gambar tidak terbaca sebagai struk/bukti QRIS. Coba foto lebih jelas."): VerifyReceiptResult {
  return {
    isValidReceipt: false,
    amount: null,
    merchant: "",
    itemGuess: "",
    summary,
  };
}

export async function POST(req: Request) {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    const authUser = await verifyBearerUser(req);
    if (!authUser) {
      return NextResponse.json(unreadableResult("Autentikasi diperlukan untuk memverifikasi struk."), { status: 401 });
    }
  }

  let expectedTask: string | undefined;
  let expectedAmount: number | undefined;
  let imageDataUrl = "";

  try {
    const body = (await req.json()) as {
      imageDataUrl?: string;
      expectedTask?: string;
      expectedAmount?: number;
    };
    imageDataUrl = typeof body.imageDataUrl === "string" ? body.imageDataUrl : "";
    expectedTask = typeof body.expectedTask === "string" ? body.expectedTask : undefined;
    expectedAmount = typeof body.expectedAmount === "number" ? body.expectedAmount : undefined;
  } catch {
    return NextResponse.json(unreadableResult("Format unggahan gambar tidak valid. Coba pilih foto lain."));
  }

  if (!imageDataUrl.startsWith("data:image/")) {
    return NextResponse.json(unreadableResult("Format gambar tidak dikenali. Gunakan file JPG atau PNG."));
  }

  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    console.error("[verify-receipt] GROQ_API_KEY missing on server");
    return NextResponse.json(
      unreadableResult("Layanan verifikasi foto belum siap di server. Silakan coba lagi nanti."),
    );
  }

  const contextHint = [
    expectedTask ? `Expected task: ${expectedTask}` : null,
    expectedAmount ? `Expected approximate amount (IDR): ${expectedAmount}` : null,
  ]
    .filter(Boolean)
    .join(" | ");

  const prompt = [
    "You are a strict receipt & payment proof verifier for an Indonesian roommate app (Sekamar).",
    "Inspect the image carefully and decide whether it is a genuine Indonesian payment proof: QRIS payment screenshot, bank/e-wallet transfer receipt (GoPay, OVO, Dana, ShopeePay, BCA, Mandiri, BRI, BNI, BSI, SeaBank, etc.), PLN electricity token receipt, depot air / minimarket / store receipt, or handwritten nota with a clear payment amount.",
    "Reject selfies, random objects, memes, blank/blurry/unreadable screenshots, or unrelated photos (set isValidReceipt=false).",
    "Extract the TOTAL amount paid in Indonesian Rupiah as a plain integer (e.g., 20000 for Rp 20.000, 100000 for Rp 100.000; null if unreadable or invalid).",
    contextHint ? `Context hint: ${contextHint}` : "",
    'Respond ONLY with a single valid JSON object (no markdown, no explanation): {"isValidReceipt": boolean, "amount": number | null, "merchant": string, "itemGuess": string, "summary": string}.',
    'Keep "summary" concise in polite Indonesian, e.g. "Bukti QRIS Rp 20.000 terbaca" or "Gambar tidak terbaca sebagai struk/bukti QRIS. Coba foto lebih jelas."',
  ]
    .filter(Boolean)
    .join("\n");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch(GROQ_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "qwen/qwen3.8-27b",
        reasoning_effort: "none",
        temperature: 0.1,
        max_completion_tokens: 400,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: prompt },
              { type: "image_url", image_url: { url: imageDataUrl } },
            ],
          },
        ],
      }),
      signal: controller.signal,
    });

    clearTimeout(timer);

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      console.error(`[verify-receipt] Groq Vision HTTP ${res.status}:`, errBody.slice(0, 400));
      return NextResponse.json(
        unreadableResult(
          res.status === 429
            ? "Verifikasi foto sedang sibuk. Tunggu sebentar lalu unggah ulang foto struknya."
            : "Gambar belum berhasil diverifikasi. Coba unggah foto struk/bukti QRIS yang lebih jelas.",
        ),
      );
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawContent = json.choices?.[0]?.message?.content ?? "";
    const parsed = safeExtractJson(rawContent, "verify-receipt");

    if (!parsed) {
      console.error("[verify-receipt] Could not parse JSON from Groq Vision response.");
      return NextResponse.json(unreadableResult());
    }

    const isValidReceipt = Boolean(parsed.isValidReceipt);
    const rawAmt = parsed.amount;
    const parsedAmt =
      typeof rawAmt === "number" && Number.isFinite(rawAmt) && rawAmt > 0
        ? Math.round(rawAmt)
        : typeof rawAmt === "string"
          ? parseInt(rawAmt.replace(/\D/g, ""), 10) || null
          : null;

    const merchant = typeof parsed.merchant === "string" ? parsed.merchant.trim() : "";
    const itemGuess = typeof parsed.itemGuess === "string" ? parsed.itemGuess.trim() : "";
    const summary =
      typeof parsed.summary === "string" && parsed.summary.trim()
        ? parsed.summary.trim()
        : isValidReceipt
          ? parsedAmt
            ? `Bukti transaksi Rp ${parsedAmt.toLocaleString("id-ID")} terbaca`
            : "Bukti transaksi terbaca"
          : "Gambar tidak terbaca sebagai struk/bukti QRIS. Coba foto lebih jelas.";

    const result: VerifyReceiptResult = {
      isValidReceipt,
      amount: isValidReceipt ? parsedAmt : null,
      merchant,
      itemGuess,
      summary,
    };
    return NextResponse.json(result);
  } catch (err) {
    clearTimeout(timer);
    console.error("[verify-receipt] Vision fetch error:", err);
    return NextResponse.json(
      unreadableResult("Verifikasi foto gagal karena koneksi terputus. Coba unggah ulang foto struknya."),
    );
  }
}
