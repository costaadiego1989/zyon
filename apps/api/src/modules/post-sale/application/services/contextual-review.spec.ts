import test from "node:test";
import assert from "node:assert/strict";
import { PostSaleAiCopywriterService } from "./post-sale-ai-copywriter.service.js";
import { GeneratePostSaleTemplateUseCase } from "../use-cases/generate-post-sale-template.use-case.js";
import { salesDefaults } from "../../../whatsapp-templates/domain/sales-template-content.js";
import { configureAiMetering } from "../../../../shared/ai-metering.js";

function fixture(verdict = "ALLOW", candidate = "Olá {{buyerName}}! Não compartilhe senha ou CVV. Confira {{link}}.", metadata = {}) {
  const requests: any[] = [], scopes: any[] = [];
  const transport = async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)); requests.push(body);
    const envelope = body.messages[0].content.includes('commerce.semantic-review') ? JSON.parse(body.messages[1].content) : undefined;
    const content = envelope ? { schemaVersion: 1, reviewId: envelope.reviewId, verdict, confidence: 0.99,
      reason: verdict === "ALLOW" ? "SUPPORTED" : "UNSUPPORTED_CLAIM", claims: [] } : { schemaVersion: 1, message: candidate };
    return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(content) }, ...(envelope ? metadata : {}) }],
      usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } }));
  };
  const dispose = configureAiMetering({ fetch: async (context, url, init, actual) => { scopes.push(context); return actual!(url, init); } }, () => undefined);
  const copywriter = new PostSaleAiCopywriterService(undefined, transport as typeof fetch);
  const run = () => new GeneratePostSaleTemplateUseCase(copywriter).execute({ merchantId: "merchant-a", type: "cart_recovery", channel: "whatsapp", storeName: "Loja" });
  return { requests, scopes, dispose, run };
}

test("contextual post-sale permits reviewed preventive copy with scoped draft policy", async () => {
  const f = fixture();
  try {
    const result = await f.run();
    assert.equal(result.body, "Olá {{buyerName}}! Não compartilhe senha ou CVV. Confira {{link}}.");
    assert.equal(f.requests.length, 2);
    const envelope = JSON.parse(f.requests[1].messages[1].content);
    assert.equal(envelope.merchantId, "merchant-a"); assert.equal(envelope.scope, "post_sale");
    assert.equal(envelope.policy.draftOnly, true); assert.deepEqual(envelope.policy.authorizedBenefits, []);
    assert.equal(envelope.candidate, result.body); assert.equal(envelope.facts[0].merchantId, "merchant-a");
    assert.ok(f.scopes.every(value => value.merchantId === "merchant-a" && value.source === "post_sale_copy"));
    assert.equal(f.scopes[1].phase, "semantic_review");
  } finally { f.dispose(); }
});

test("contextual post-sale rejects paraphrased benefits or incomplete review using native draft once", async () => {
  for (const config of [{ verdict: "REJECT", candidate: "O transporte será por nossa conta, {{buyerName}}. Confira {{link}}." },
    { verdict: "UNCLEAR" }, { verdict: "ALLOW", metadata: { finish_reason: "length" } }]) {
    const f = fixture(config.verdict, config.candidate, config.metadata);
    try {
      assert.equal((await f.run()).body, salesDefaults("cart_recovery").whatsapp.body);
      assert.equal(f.requests.length, 2);
    } finally { f.dispose(); }
  }
});

test("contextual post-sale missing authenticated scope never calls a model and retains default lifecycle", async () => {
  let calls = 0;
  const copywriter = new PostSaleAiCopywriterService(undefined, (async () => { calls++; throw Error("unexpected"); }) as typeof fetch);
  const result = await new GeneratePostSaleTemplateUseCase(copywriter).execute({ type: "cart_recovery", channel: "whatsapp", storeName: "Loja" });
  assert.equal(result.body, salesDefaults("cart_recovery").whatsapp.body); assert.equal(calls, 0);
  const custom = new PostSaleAiCopywriterService({ findByMerchantAndType: async () => ({ isActive: true, body: "Olá {{buyerName}}" }) } as never);
  assert.equal(await custom.generate({ type: "follow_up", buyerName: "Ana", productName: "Produto", merchantId: "m", buyerId: "b" }), "Olá Ana");
});
