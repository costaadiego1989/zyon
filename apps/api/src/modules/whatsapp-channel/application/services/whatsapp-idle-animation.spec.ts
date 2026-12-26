import test from "node:test";
import assert from "node:assert/strict";
import { startWhatsAppRequest } from "../../../../shared/whatsapp/whatsapp-automation-context.js";
import { WhatsAppIdleJob } from "./whatsapp-idle.job.js";

for (const scenario of ["idle", "resumed", "unknown", "lost", "sticker failed"]) {
  test("idle animation respects the delivery barrier: " + scenario, async t => {
    const old = process.env.API_PUBLIC_URL;
    process.env.API_PUBLIC_URL = "https://api.example.test";
    t.after(() => { if (old === undefined) delete process.env.API_PUBLIC_URL; else process.env.API_PUBLIC_URL = old; });
    const sent: any[] = [];
    const scope = Object.freeze({ kind: "whatsapp" as const, merchantId: "shop", configId: "cfg", provider: "META_CLOUD" as const,
      recipient: "+5511999990000", accountId: "phone", deviceId: "device" });
    let state = "";
    const db = { $transaction: async (cb: any) => cb(db), $queryRaw: async () => [],
      whatsAppDelivery: { createMany: async () => ({ count: 1 }),
        updateMany: async ({ data }: any) => { state = data.state; return { count: state === "sent" && scenario === "lost" ? 0 : 1 }; },
        findFirst: async ({ where }: any) => where.state === state ? { id: "episode" } : null } };
    const sender = { sendText: (m: any) => startWhatsAppRequest({ ...scope, messageId: m.correlationId }, async () => {
      sent.push(m);
      if (m.uiMessage && scenario === "sticker failed") throw new Error("offline");
      return scenario === "unknown" ? { status: "unknown", messageId: "" } : { status: "sent", messageId: "accepted" };
    }) };
    const job = new WhatsAppIdleJob(db as any, {} as any, { idleInvalidation: (_a: any, _b: any, id: string, req: any) => {
      assert.equal(req.messageId, id);
    } } as any, sender as any, { executeIdle: async () => ({ stage: "cart", revision: 1, message: "Posso ajudar?" }) } as any);
    t.mock.method(job as any, "eligible", async () => scenario === "resumed" && sent.length ? undefined : { scope, stage: "cart", revision: 1 });
    await (job as any).dispatch({ id: "idle_notification:episode", merchantId: "shop", configId: "cfg" });
    assert.equal(sent[0].text, "Posso ajudar?");
    assert.equal(state, scenario === "unknown" ? "submission_unknown" : "sent");
    assert.equal(sent.length, scenario === "idle" || scenario === "sticker failed" ? 2 : 1);
    if (sent.length === 2) assert.deepEqual(sent[1].uiMessage, { type: "sticker", media: { link: "https://api.example.test/whatsapp/presentation/idle-v1.webp" } });
  });
}
