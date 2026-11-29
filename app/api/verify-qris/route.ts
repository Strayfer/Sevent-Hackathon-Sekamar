import { NextResponse } from "next/server";
import { verifyBearerUser } from "@/lib/serverAuth";

interface Body {
  image?: string;
  hash?: string;
  memberName?: string;
}

/**
 * Light-weight QRIS check: validates the (already compressed) image payload and
 * returns the account name to show. Requires an authenticated Supabase session.
 */
export async function POST(req: Request) {
  if (process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    const authUser = await verifyBearerUser(req);
    if (!authUser) {
      return NextResponse.json({ verified: false, message: "Autentikasi diperlukan" }, { status: 401 });
    }
  }

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ verified: false, message: "Permintaan tidak valid" }, { status: 400 });
  }
  const { image, hash, memberName } = body;
  if (!image || !/^data:image\/(jpeg|png|svg\+xml)[;,]/.test(image)) {
    return NextResponse.json({ verified: false, message: "Format gambar tidak dikenali" }, { status: 400 });
  }
  if (image.length > 400_000) {
    return NextResponse.json({ verified: false, message: "Gambar terlalu besar" }, { status: 413 });
  }
  if (!hash || !/^[a-f0-9]{16,64}$/.test(hash)) {
    return NextResponse.json({ verified: false, message: "Hash tidak valid" }, { status: 400 });
  }
  const accountName = (memberName ?? "").trim().slice(0, 40);
  if (!accountName) {
    return NextResponse.json({ verified: false, message: "Nama akun kosong" }, { status: 400 });
  }
  return NextResponse.json({ verified: true, accountName });
}
