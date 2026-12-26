import { Buffer } from "node:buffer";

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

export function publicProductImage(link: string): URL | undefined {
  const url = new URL(link);
  const hosts = new Set(["images.unsplash.com", ...(process.env.META_IMAGE_DOWNLOAD_ALLOWED_HOSTS ?? "").split(",").map(host => host.trim().toLowerCase()).filter(Boolean)]);
  const bucket = process.env.AWS_S3_BUCKET ?? "", region = process.env.AWS_S3_REGION ?? "us-east-1";
  if (/^[a-z0-9.-]{3,63}$/.test(bucket) && /^[a-z0-9-]+$/.test(region)) {
    hosts.add(`${bucket}.s3.${region}.amazonaws.com`); hosts.add(`${bucket}.s3.amazonaws.com`);
  }
  for (const setting of [process.env.S3_PUBLIC_URL, process.env.R2_PUBLIC_URL, process.env.MEDIA_PUBLIC_BASE_URL]) {
    if (setting) { try { hosts.add(new URL(setting).hostname); } catch { /* optional public storage setting */ } }
  }
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("whatsapp_image_source_invalid");
  if (!hosts.has(url.hostname) && !/^[a-z0-9-]+\.r2\.dev$/.test(url.hostname)) return undefined;
  return url;
}

export async function readProductImage(url: URL, request: <T>(start: () => Promise<T>) => Promise<T>, timeout = 12000) {
  const download = await request(() => fetch(url, { redirect: "error", signal: AbortSignal.timeout(timeout) }));
  if (!download.ok || !download.body) throw new Error("whatsapp_image_download_failed");
  const declared = Number(download.headers.get("content-length"));
  if (declared > MAX_IMAGE_BYTES) { await download.body.cancel(); throw new Error("whatsapp_image_too_large"); }
  const reader = download.body.getReader();
  const chunks: Uint8Array[] = []; let size = 0;
  try {
    for (;;) {
      const result = await reader.read(); if (result.done) break;
      size += result.value.byteLength;
      if (size > MAX_IMAGE_BYTES) { await reader.cancel(); throw new Error("whatsapp_image_too_large"); }
      chunks.push(result.value);
    }
  } finally { reader.releaseLock(); }
  const bytes = Buffer.concat(chunks);
  return bytes;
}
