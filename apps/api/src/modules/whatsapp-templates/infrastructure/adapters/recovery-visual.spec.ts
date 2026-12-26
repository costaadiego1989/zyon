import test from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { RecoveryMessageJournal } from "../../../cart-recovery/infrastructure/recovery-message-journal.js";
import { RecoveryVersionResolver } from "../../../cart-recovery/application/services/recovery-version-resolver.js";
import { SendWhatsAppMessageUseCase } from "../../application/use-cases/send-whatsapp-message.use-case.js";
import { MetaCloudTemplateAdapter } from "./meta-cloud-template.adapter.js";
import { WhatsAppTemplateSenderAdapter } from "./whatsapp-template-sender.adapter.js";
import { recoveryProductSummary, recoveryProducts, recoveryVisualModel, visualReview } from "../../domain/recovery-visual.js";
import { recoveryPhoto } from "./recovery-photo.js";

test("the image review shifts the existing variables without losing repetitions", () => {
  const payload = visualReview("cart_v1", "Oi {{1}}. Link {{2}}. Até breve, {{1}}.", { 1: "Ana", 2: "https://example.org" }, "sample-handle");
  assert.equal(payload.name, "cart_v1_visual_v1");
  assert.ok(payload.components[1].text!.endsWith("Oi {{3}}. Link {{4}}. Até breve, {{3}}."));
  assert.deepEqual(payload.components[1].example.body_text?.[0].slice(2), ["Ana", "https://example.org"]);
  assert.throws(() => visualReview("cart_v1", "{{1}}", {}, "sample"));
});

const line = { name: "Mouse", price: 12.35, variantId: "v", quantity: 2 };
test("bounded item list, full subtotal in cents and no empty or invalid checkout", () => {
  for (const items of [[], [{ ...line, quantity: -1 }], [{ ...line, price: NaN }]])
    assert.equal(recoveryProducts({ currency: "BRL", items }), undefined);
  const saved = { variantId: "v", name: "Mouse", quantity: 2, unitPriceCents: 1235 };
  assert.deepEqual(recoveryProducts({ items: [saved] }), recoveryProducts({ currency: "BRL", items: [line] }));
  assert.equal(recoveryProducts({ currency: "USD", items: [saved] }), undefined);
  assert.equal(recoveryProducts({ currency: "BRL", items: [{ ...line, unitPriceCents: 1 }] }), undefined);
  const summary = recoveryProductSummary([saved, saved, saved, saved]);
  assert.match(summary.summary, /\+2 itens$/);
  assert.match(summary.subtotal, /98,80/);
});
test("one, two and three products are encoded as a single JPEG", async () => {
  const photo = await sharp({ create: { width: 70, height: 50, channels: 3, background: "red" } }).webp().toBuffer();
  for (const count of [1, 2, 3]) {
    const meta = await sharp(await recoveryPhoto(Array(count).fill(photo))).metadata();
    assert.deepEqual([meta.format, meta.width, meta.height], ["jpeg", 1080, 570]);
  }
});

for (const scenario of ["initial", "24h", "72h", "not approved", "different text", "missing image", "upload failed", "new payment", "unknown"]) {
  test("visual cart recovery " + scenario, async t => {
    const step = scenario === "24h" ? 1 : scenario === "72h" ? 2 : 0;
    const template = { merchantId: "shop", id: "t", type: "cart_recovery", channel: "whatsapp", isActive: true,
      metaRevision: 2, body: "Olá {{buyerName}}! Confira {{link}}.", metaTemplateBody: "Olá {{1}}! Confira {{2}}.",
      metaVariableMap: { "1": "buyerName", "2": "link" }, metaLanguage: "pt_BR", metaCategory: "MARKETING",
      metaStatus: "approved", metaWabaId: "123456789", twilioContentSid: "zyon_recovery_test" };
    const model = recoveryVisualModel(template.twilioContentSid, template.metaTemplateBody)!;
    const configs: any = { findByMerchantId: async () => ({ id: "cfg", merchantId: "shop", provider: "META_CLOUD", status: "ACTIVE", enabled: true,
      credentials: { accessToken: "test", phoneNumberId: "987654321", wabaId: "123456789" } }) };
    const repo: any = { findByMerchantAndType: async () => template };
    const submission = new MetaCloudTemplateAdapter(configs);
    const resolver = new RecoveryVersionResolver({ steps: { stepHistory: async () => ({ versions: [], selections: [] }) } } as any, repo, submission);
    const sender = new WhatsAppTemplateSenderAdapter(configs, repo, submission, resolver);
    const requests: any[] = [];
    const media = await sharp({ create: { width: 70, height: 60, channels: 3, background: "green" } }).png().toBuffer();
    const original = globalThis.fetch;
    t.after(() => { globalThis.fetch = original; });
    let uploaded = false;
    globalThis.fetch = async (url, init) => {
      if (String(url).includes("/message_templates")) return Response.json({ data: [
        { name: template.twilioContentSid, language: "pt_BR", category: "MARKETING", status: "APPROVED", components: [{ type: "BODY", text: template.metaTemplateBody }] },
        { name: model.name, language: "pt_BR", category: "MARKETING", status: scenario === "not approved" ? "PENDING" : "APPROVED",
          components: [{ type: "HEADER", format: "IMAGE" }, { type: "BODY", text: scenario === "different text" ? "other" : model.text }] }] });
      if (String(url).startsWith("https://images.unsplash.com/")) return new Response(new Uint8Array(media));
      if (String(url).endsWith("/media")) {
        uploaded = true;
        return scenario === "upload failed" ? new Response(null,{ status: 503 }) : Response.json({ id: "45678" });
      }
      assert.match(String(url), /\/messages$/);
      requests.push(JSON.parse(String(init?.body)));
      if (scenario === "unknown") throw new Error("no response");
      return Response.json({ messages: [{ id: "wamid.test" }] });
    };
    const attempt = { findFirst: async ({ where }: any) => {
      assert.equal(where.merchantId, "shop"); assert.equal(where.id, "attempt"); assert.equal(where.step, step || undefined);
      return { sessionId: "checkout" };
    } };
    const db: any = { recoveryMessage: { findFirst: async () => null }, recoveryAttempt: step ? undefined : attempt,
      recoveryFollowUp: step ? attempt : undefined, checkoutSession: { findFirst: async () => ({ cart: { currency: "BRL", items: [line] } }) },
      productVariant: { findMany: async ({ where }: any) => {
        assert.equal(where.product.merchantId, "shop");
        return [{ id: "v", media: scenario === "missing image" ? [] : [{ url: "https://images.unsplash.com/p.png" }] }];
      } } };
    let history: any;
    t.mock.method(RecoveryMessageJournal.prototype, "prepare", async (_m: string, _id: string, _ch: string, snapshot: any) => { history = snapshot; return "entry"; });
    t.mock.method(RecoveryMessageJournal.prototype, "complete", async () => {});
    const result = await new SendWhatsAppMessageUseCase(repo, sender, undefined, undefined, configs, db, resolver).execute({
      merchantId: "shop", correlationId: "attempt", recoveryStep: step, type: "cart_recovery", toPhone: "11999991111",
      variables: { buyerName: "Ana", link: "https://store.test/recover" },
      assertDispatchAuthorized: async () => { if (uploaded && scenario === "new payment") throw new Error("paid"); },
    });
    if (scenario === "new payment") { assert.equal(requests.length, 0); assert.equal(result.status, "skipped"); return; }
    assert.equal(requests.length, 1);
    const sent = requests[0].template;
    assert.equal(history.template, sent.name);
    const visual = ["initial", "24h", "72h", "unknown"].includes(scenario);
    assert.equal(sent.name, visual ? model.name : template.twilioContentSid);
    assert.equal(result.status, scenario === "unknown" ? "uncertain" : "sent");
    if (visual) {
      assert.equal(sent.components[0].parameters[0].image.id, "45678");
      assert.match(history.body, /2× Mouse/);
      assert.deepEqual(sent.components[1].parameters.map((p: any) => p.text), ["2× Mouse", "R$\u00a024,70", "Ana", "https://store.test/recover"]);
    } else assert.deepEqual(sent.components.map((c: any) => c.type), ["body"]);
  });
}
