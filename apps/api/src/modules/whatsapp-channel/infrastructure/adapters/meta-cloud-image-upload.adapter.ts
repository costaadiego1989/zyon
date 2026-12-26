import { Injectable } from "@nestjs/common";
import { currentWhatsAppExecution, startWhatsAppRequest, WhatsAppAiSuppressedError, type WhatsAppRequestScope } from "../../../../shared/whatsapp/whatsapp-automation-context.js";

import { publicProductImage, readProductImage } from "../../../../shared/whatsapp/product-image.js";

/** Fetch only configured public media origins, then let Meta serve the actual
 * JPEG/PNG instead of relying on its background crawler to hotlink a CDN. */
@Injectable()
export class MetaCloudImageUploadAdapter {
  private readonly cache = new Map<string, { id: string; expiresAt: number }>();

  async prepare(input: { link: string; phoneNumberId: string; accessToken: string; graph: string; scope?: WhatsAppRequestScope }): Promise<string | undefined> {
    const request = <T>(start: () => Promise<T>): Promise<T> => {
      if (input.scope) return startWhatsAppRequest(input.scope, start);
      if (currentWhatsAppExecution()) throw new WhatsAppAiSuppressedError();
      return start();
    };
    const url = publicProductImage(input.link);
    if (!url) return undefined;
    const key = `${input.phoneNumberId}:${url.href}`;
    const previous = this.cache.get(key);
    if (previous && previous.expiresAt > Date.now()) return previous.id;
    const bytes = await readProductImage(url, request);
    const mime = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff ? "image/jpeg"
      : bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) ? "image/png" : undefined;
    if (!mime || !bytes.length) throw new Error("whatsapp_image_type_unsupported");
    const form = new FormData();
    form.set("messaging_product", "whatsapp"); form.set("type", mime);
    form.set("file", new Blob([new Uint8Array(bytes)], { type: mime }), mime === "image/png" ? "product.png" : "product.jpg");
    const upload = await request(() => fetch(`${input.graph}/${input.phoneNumberId}/media`, { method: "POST", body: form,
      headers: { Authorization: `Bearer ${input.accessToken}` }, redirect: "error", signal: AbortSignal.timeout(15000) }));
    const result = await upload.json().catch(() => ({})) as { id?: unknown };
    if (!upload.ok || typeof result.id !== "string" || !/^\d+$/.test(result.id)) throw new Error("whatsapp_image_upload_failed");
    if (this.cache.size >= 200) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, { id: result.id, expiresAt: Date.now() + 24 * 60 * 60_000 });
    return result.id;
  }
}
