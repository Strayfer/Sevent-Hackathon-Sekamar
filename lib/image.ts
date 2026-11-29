import type { ProofMeta } from "./types";

export async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export async function hashFile(file: Blob): Promise<string> {
  return sha256Hex(await file.arrayBuffer());
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Gambar tidak bisa dibaca"));
    img.src = url;
  });
}

function renderResizedJpeg(img: HTMLImageElement, maxSize: number, quality: number): string {
  const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * scale));
  const h = Math.max(1, Math.round(img.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas tidak tersedia");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  return canvas.toDataURL("image/jpeg", quality);
}

/** Resize receipt/proof photo to max 720px on the longest edge and export as JPEG (0.65 quality) data URL (~40–80 KB). */
export async function compressReceiptImage(file: File): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    return renderResizedJpeg(img, 720, 0.65);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Resize to max 360px on the longest side and re-encode as JPEG 0.72 (used for QRIS cards). */
export async function compressImage(
  file: File,
  maxSize = 360,
  quality = 0.72,
): Promise<{ dataUrl: string; hash: string }> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const dataUrl = renderResizedJpeg(img, maxSize, quality);
    const hash = await hashFile(file);
    return { dataUrl, hash };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Proof / receipt metadata + SHA-256 hash. */
export async function proofMeta(file: File): Promise<ProofMeta> {
  return {
    fileName: file.name,
    size: file.size,
    type: file.type,
    hash: await hashFile(file),
  };
}
