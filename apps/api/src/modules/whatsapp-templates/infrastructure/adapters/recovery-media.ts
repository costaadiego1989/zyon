import type { PrismaClient } from "@prisma/client";
import type { ConnectedMetaCloudCredentials } from "../../../whatsapp-channel/domain/services/connected-meta-cloud-credentials.js";
import { publicProductImage, readProductImage } from "../../../../shared/whatsapp/product-image.js";
import { recoveryProducts, recoveryProductSummary } from "../../domain/recovery-visual.js";


/** Resolve only the merchant's own saved checkout. Never fetch buyer-supplied URLs. */
export async function prepareRecoveryMedia(db: PrismaClient, merchantId: string, id: string, step: number,
  connection: ConnectedMetaCloudCredentials) {
  const select = { sessionId: true };
  const attempt = step === 0
    ? await db.recoveryAttempt.findFirst({ where: { id, merchantId }, select })
    : await db.recoveryFollowUp.findFirst({ where: { id, merchantId, step }, select });
  if (!attempt) return;
  const session = await db.checkoutSession.findFirst({ where: { merchantId, sessionId: attempt.sessionId }, select: { cart: true } });
  const products = recoveryProducts(session?.cart);
  if (!products) return;
  const variants = await db.productVariant.findMany({
    where: { id: { in: products.map(p => p.variantId) }, product: { merchantId, isActive: true } },
    select: { id: true, media: { where: { type: "IMAGE" }, orderBy: { order: "asc" }, take: 1, select: { url: true } } },
  });
  const photos = new Map(variants.map(v => [v.id, v.media[0]?.url]));
  if (products.some(p => !photos.has(p.variantId))) return;
  const links = products.slice(0, 3).map(p => photos.get(p.variantId)).filter((v): v is string => !!v);
  const frames = await Promise.all([...new Set(links)].map(async link => {
    try {
      const url = publicProductImage(link);
      if (url && !url.port) return await readProductImage(url, start => start(), 3500);
    } catch { /* Missing catalog photos should not stop the reminder. */ }
  }));
  const available = frames.filter(f => f !== undefined);
  if (!available.length) return;
  const { recoveryPhoto } = await import("./recovery-photo.js");
  const bytes = await recoveryPhoto(available);
  const form = new FormData();
  form.set("messaging_product", "whatsapp");
  form.set("type", "image/jpeg");
  form.set("file", new Blob([new Uint8Array(bytes)], { type: "image/jpeg" }), "carrinho.jpg");
  const res = await fetch("https://graph.facebook.com/v23.0/" + connection.phoneNumberId + "/media", {
    method: "POST", body: form, redirect: "error", signal: AbortSignal.timeout(5000),
    headers: { Authorization: "Bearer " + connection.accessToken },
  });
  if (!res.ok) return;
  const result = await res.json() as { id?: unknown };
  if (typeof result.id !== "string" || !/^\d+$/.test(result.id)) return;
  return { mediaId: result.id, ...recoveryProductSummary(products) };
}
