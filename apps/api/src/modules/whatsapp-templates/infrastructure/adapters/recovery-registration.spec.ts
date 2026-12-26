import test from "node:test";
import assert from "node:assert/strict";
import { MetaCloudTemplateAdapter } from "./meta-cloud-template.adapter.js";
import { RecoveryTemplateLifecycleUseCase } from "../../application/use-cases/recovery-template-lifecycle.use-case.js";
import { prepareRecoveryWhatsApp, RECOVERY_TEMPLATE_DEFAULTS } from "../../domain/recovery-template-content.js";

for (const scenario of ["signup", "existing", "pending", "rejected", "changed account", "timeout", "failed lookup", "rate limit"]) {
  test("automatic recovery image review: " + scenario, async t => {
    const original = globalThis.fetch;
    const app = process.env.META_EMBEDDED_SIGNUP_APP_ID;
    process.env.META_EMBEDDED_SIGNUP_APP_ID = "77777";
    t.after(() => {
      globalThis.fetch = original;
      if (app === undefined) delete process.env.META_EMBEDDED_SIGNUP_APP_ID;
      else process.env.META_EMBEDDED_SIGNUP_APP_ID = app;
    });
    const body = RECOVERY_TEMPLATE_DEFAULTS.whatsapp.body;
    const prepared = prepareRecoveryWhatsApp(body);
    const signup = scenario === "signup";
    let wabaId = "123456789";
    const configs: any = { findByMerchantId: async () => ({ merchantId: "shop", provider: "META_CLOUD", status: "ACTIVE", enabled: true,
      credentials: { accessToken: "test", phoneNumberId: "987654321", wabaId } }) };
    const row: any = { merchantId: "shop", type: "cart_recovery", body, metaRevision: 1, metaCategory: "MARKETING",
      metaTemplateBody: prepared.metaBody, metaStatus: signup ? "draft" : "approved", twilioContentSid: signup ? null : "base" };
    const repo: any = { ensure: async () => {}, read: async () => ({ whatsapp: row }), due: async () => [row],
      claim: async () => true, complete: async (_: unknown, result: any) => {
        row.metaStatus = result.status;
        if (result.contentSid) row.twilioContentSid = result.contentSid;
      } };
    const adapter = new MetaCloudTemplateAdapter(configs);
    const service = new RecoveryTemplateLifecycleUseCase(repo, adapter, configs);
    const writes: any[] = [];
    const uploads: number[] = [];
    globalThis.fetch = async (target, init) => {
      const url = new URL(String(target));
      if (url.pathname.endsWith("/77777/uploads")) return Response.json({ id: "upload:abc?sig=a_b" });
      if (url.pathname.endsWith("/upload:abc")) {
        uploads.push((init?.body as Uint8Array)[0]);
        if (scenario === "changed account") wabaId = "88888";
        return Response.json({ h: "review-handle" });
      }
      if (!url.pathname.endsWith("/123456789/message_templates")) throw Error("unexpected route");
      if (init?.method === "POST") {
        writes.push(JSON.parse(String(init.body)));
        if (scenario === "timeout") throw Error("timeout");
        return Response.json({ status: "PENDING" });
      }
      if (url.searchParams.has("name")) {
        if (scenario === "failed lookup") return new Response(null, { status: 500 });
        if (scenario === "rate limit") return Response.json({}, { status: 429 });
        return Response.json({ data: [] });
      }
      const base = { name: "base", category: "MARKETING", language: "pt_BR", status: "APPROVED", components: [{ type: "BODY", text: prepared.metaBody }] };
      return Response.json({ data: [base, ...(["pending","rejected"].includes(scenario)
        ? [{ ...base, name: "base_visual_v1", status: scenario.toUpperCase() }] : [])] });
    };
    if (signup) await service.submit("shop", "cart_recovery");
    else await service.processDue();
    if (scenario === "timeout") await service.processDue();
    assert.equal(row.metaStatus, signup ? "submitted" : "approved");
    assert.equal(writes.length, signup ? 2 : ["timeout","existing"].includes(scenario) ? 1 : 0);
    if (writes.length) {
      assert.deepEqual(uploads, [255]);
      const review = writes.at(-1);
      assert.equal(review.name, row.twilioContentSid + "_visual_v1");
      assert.deepEqual(review.components[0].example.header_handle, ["review-handle"]);
      assert.equal(review.category, "MARKETING");
      assert.deepEqual(review.components[1].example.body_text[0].slice(2), Object.values(prepared.sampleVariables));
    }
  });
}
