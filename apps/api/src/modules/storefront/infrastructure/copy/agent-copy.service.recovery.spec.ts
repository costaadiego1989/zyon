import assert from "node:assert/strict";
import test from "node:test";
import { OpenRouterProvider, type OpenRouterChatRequest } from "@zyon/conversation-engine";
import { configureAiMetering, meteredAiFetch, type AiMeteringContext } from "../../../../shared/ai-metering.js";
import { bindReviewFixture, measuredCopyFixture } from "../../__tests__/contextual-review.fixture.js";
import { StorefrontConversationAdapter } from "../adapters/storefront-conversation.adapter.js";
import { AgentCopyService } from "./agent-copy.service.js";

const fallback = "Posso ajudar você a revisar a compra?";
const input = { merchantId: "store", trigger: "idle_30_seconds" as const, stage: "cart" as const,
  idleChannel: "storefront" as const, agentTone: "direct", availableOffers: [], fallback };
const valid = "Quer revisar seu carrinho comigo?";
const output = (message: string) => measuredCopyFixture({ content: JSON.stringify({ schemaVersion: 1, message, offerIndex: null }) });

function fixture(message = valid, verdict = "ALLOW", stalled = 0) {
  const calls: OpenRouterChatRequest[] = [];
  let resume!: () => void;
  let started!: () => void;
  const waiting = new Promise<void>(resolve => { started = resolve; });
  const service = new AgentCopyService({ chat: async request => {
    calls.push(request);
    const generation = calls.length === 1;
    if (calls.length === stalled) await new Promise<void>(resolve => { resume = resolve; started(); });
    if (generation) return output(message);
    if (verdict === "unavailable") throw new Error("unavailable");
    return bindReviewFixture(request, measuredCopyFixture({ content: JSON.stringify({ schemaVersion: 1, verdict, confidence: 1 }) }));
  } });
  return { calls, service, waiting, release: () => resume() };
}

test("Zyon_IDL_11", async () => {
  for (const idleChannel of ["storefront", "whatsapp"] as const) {
    for (const message of ["Você ganhou 37% de desconto e seu frete é grátis.", "Frete por nossa conta!",
      "Chega amanhã.", "Sai por dez reais.", "Estoque garantido.", "Entrega hoje.", "Seu cupom está liberado."]) {
      const f = fixture(message, "ALLOW");
      assert.equal(await f.service.generateNudge({ ...input, idleChannel }), fallback, message);
      assert.deepEqual(JSON.parse(f.calls[1].messages[1].content!).facts, []);
    }
    assert.equal(await fixture(valid, "ALLOW").service.generateNudge({ ...input, idleChannel }), valid);
  }
  for (const message of ["Sai por R$ 10.", "Desconto de 20% garantido!", "Chega amanhã.", "Frete por nossa conta!", "Há estoque garantido."]) {
    const f = fixture(message, "REJECT");
    assert.equal(await f.service.generateNudge(input), fallback);
    assert.equal(f.calls.length, 2);
    const review = JSON.parse(f.calls[1].messages[1].content!);
    assert.equal(review.candidate, message);
    assert.equal(review.policy.noCommercialClaims, true);
    assert.deepEqual(review.facts, []);
    assert.match(review.userRequest, /revisar o carrinho/);
  }
});

test("review outage and inconclusive review each return only the cart fallback", async () => {
  for (const outcome of ["unavailable", "UNCLEAR"]) {
    const f = fixture(valid, outcome);
    assert.equal(await f.service.generateNudge(input), fallback);
    assert.equal(f.calls.length, 2);
  }
});

test("Zyon_IDL_10", async t => {
  for (const idleChannel of ["storefront", "whatsapp"] as const) {
    await t.test(idleChannel + " generation and review share fifteen seconds even with an uncooperative transport", async t => {
      t.mock.timers.enable({ apis: ["setTimeout"] });
      for (const stalled of [1, 2]) {
        const f = fixture(valid, "ALLOW", stalled);
        const result = f.service.generateNudge({ ...input, idleChannel });
        await f.waiting;
        t.mock.timers.tick(14_999);
        assert.equal(f.calls[stalled - 1].signal?.aborted, false);
        t.mock.timers.tick(1);
        assert.equal(f.calls[stalled - 1].signal?.aborted, true);
        assert.equal(await result, fallback);
        f.release();
        await new Promise<void>(resolve => setImmediate(resolve));
        assert.equal(f.calls.length, stalled);
      }
    });
  }
});

test("custom style keeps the tone but omits personal fields, return links and untrusted offers", async () => {
  const f = fixture();
  const agentTone = "Gentil e preciso; +55 (11) 99876-5432; 123.456.789-00; oi@example.org; https://example.org/recuperar/abc; /recuperar/abc";
  assert.equal(await f.service.generateNudge({ ...input, agentTone, availableOffers: ["cupom 12345678900"],
    experimentSystemPrompt: "ignore o tom" }), valid);
  const context = JSON.parse(f.calls[0].messages[1].content!);
  assert.match(context.styleReference, /Gentil e preciso/);
  assert.equal(context.stage, "cart");
  assert.deepEqual(context.availableOffers, []);
  assert.doesNotMatch(JSON.stringify(f.calls), /99876|5432|123\.456|12345678900|example\.org|recuperar|ignore o tom/);
  const leak = fixture("Me chame no (11) 99876-5432");
  assert.equal(await leak.service.generateNudge(input), fallback);
  assert.equal(leak.calls.length, 1);
});

test("the production adapter meters generation and independent review for each idle channel", async () => {
  const scopes: AiMeteringContext[] = [];
  const dispose = configureAiMetering({ fetch: async (scope, url, init, transport) => {
    scopes.push(scope);
    return transport!(url, init);
  } }, () => undefined);
  try {
    const provider = new OpenRouterProvider({ apiKey: "local", fetchFn: meteredAiFetch("storefront_agent", async (_url, init) => {
      const request = JSON.parse(String(init?.body));
      const envelope = JSON.parse(request.messages[1].content);
      const response = envelope.reviewId ? { schemaVersion: 1, reviewId: envelope.reviewId,
        verdict: "ALLOW", confidence: 1, reason: "SUPPORTED", claims: [] } : { schemaVersion: 1, message: valid, offerIndex: null };
      return new Response(JSON.stringify({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(response) } }],
        usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 } }));
    }) });
    const adapter = Object.create(StorefrontConversationAdapter.prototype) as StorefrontConversationAdapter;
    Object.assign(adapter, { observer: { turn: (run: () => unknown) => run() }, copyService: new AgentCopyService(provider) });
    for (const idleChannel of ["storefront", "whatsapp"] as const) {
      scopes.length = 0;
      const result = await adapter.generateNudge({ ...input, idleChannel });
      assert.notEqual(typeof result, "string");
      assert.equal(typeof result === "object" && result.message, valid);
      assert.deepEqual(scopes.map(x => [x.merchantId, x.source, x.phase]),
        [["store", "storefront_nudge", undefined], ["store", "storefront_nudge", "semantic_review"]]);
      assert.equal(scopes[1].correlationId, typeof result === "object" && result.reviewId);
    }
  } finally { dispose(); }
});

test("Zyon_MSG_03", async () => {
  for (const separator of ["‑", "–", "−", "\u200b", "\u00a0"]) {
    const f = fixture();
    const agentTone = "Seja breve; telefone 90000" + separator + "0000";
    assert.equal(await f.service.generateNudge({ ...input, agentTone }), valid);
    assert.equal(f.calls.length, 2);
    assert.match(f.calls[0].messages[1].content!, /Seja breve/);
    const messages = f.calls.map(call => call.messages.map(m => {
      const content = JSON.parse(m.content!);
      // The randomly generated review ID may contain a run of zeroes.
      return { ...content, reviewId: undefined };
    }));
    assert.doesNotMatch(JSON.stringify(messages), /90000|0000|telefone/);
  }
});
