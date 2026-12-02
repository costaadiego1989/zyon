import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { GenerateSeoSuggestionsUseCase } from "./generate-seo-suggestions.use-case.js";

const valid = { titles: ["Loja Bairro", "Catálogo da Loja Bairro", "Conheça a Loja Bairro"],
  descriptions: ["Consulte o catálogo da loja.", "Veja as opções publicadas.", "Conheça a loja e seus detalhes."],
  keywords: ["loja", "bairro", "catálogo", "opções", "informações"] };
const input = { prompt: "Uma loja de bairro com opções no catálogo", tone: "profissional" as const };
const usage = { promptTokens: 2, completionTokens: 1, totalTokens: 3 };
function fixture(t: TestContext, value: unknown, patch: Record<string, unknown> = {}, verdict = "ALLOW") {
  const requests: any[] = [], reads: any[] = [];
  const content = typeof value === "string" ? value : JSON.stringify(value);
  t.mock.method(globalThis, "fetch", async (_url: unknown, init: any) => {
    requests.push(JSON.parse(init.body)); return Response.json({ choices: [{ finish_reason: "stop", message: { content } }],
      usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 } });
  });
  const complete = async (request: any) => {
    requests.push(request);
    if (request.purpose === "semantic_review") {
      const context = JSON.parse(request.messages[1].content);
      return { content: JSON.stringify({ schemaVersion: 1, reviewId: context.reviewId, verdict, confidence: 1,
        reason: verdict === "ALLOW" ? "SUPPORTED" : "UNSUPPORTED_CLAIM", claims: [] }), finishReason: "stop", usageKnown: true, usage };
    }
    return { content, finishReason: "stop", usageKnown: true, usage, ...patch };
  };
  const prisma = { merchant: { findUnique: async (query: unknown) => { reads.push(query); return { id: "merchant", name: "Loja Bairro" }; } } };
  return { service: new (GenerateSeoSuggestionsUseCase as any)(prisma, complete), requests, reads, prisma };
}

const fallback = { titles: ["Loja Bairro | Loja online", "Loja Bairro | Catálogo", "Loja Bairro | Conheça a loja"],
  descriptions: ["Conheça as opções e as informações publicadas pela loja.", "Consulte os detalhes das opções no catálogo da loja.", "Veja as condições atuais do seu pedido antes de concluir."],
  keywords: ["loja online", "catálogo", "informações", "atendimento", "opções"] };

test("expanded store-seo invalid field types counts and extra prose produce only the neutral canonical fallback", async t => {
  for (const value of [{ ...valid, keywords: [7] }, { ...valid, titles: ["apenas um"] }, { ...valid, descriptions: [] },
    { ...valid, extra: true }, { ...valid, titles: ["x".repeat(71), "dois", "três"] }, "prefix " + JSON.stringify(valid)]) {
    const f = fixture(t, value);
    assert.deepEqual(await f.service.execute("merchant", input), fallback); assert.equal(f.requests.length, 1);
  }
});

test("expanded store-seo refusal incomplete and unknown usage cannot return an unreviewed model draft", async t => {
  for (const patch of [{ finishReason: "length" }, { refusal: "refused" }, { usageKnown: false }]) {
    const f = fixture(t, valid, patch);
    assert.deepEqual(await f.service.execute("merchant", input), fallback); assert.equal(f.requests.length, 1);
  }
});

test("expanded store-seo complete reviewed draft preserves all fields and scoped canonical brand facts", async t => {
  const f = fixture(t, valid);
  assert.deepEqual(await f.service.execute("merchant", input), valid); assert.equal(f.requests.length, 2);
  assert.deepEqual(f.reads, [{ where: { id: "merchant" }, select: { id: true, name: true } }]);
  const review = JSON.parse(f.requests[1].messages[1].content);
  assert.equal(review.merchantId, "merchant"); assert.equal(review.candidate, JSON.stringify(valid));
  assert.deepEqual(review.facts[0].value, { name: "Loja Bairro" }); assert.equal(review.policy.grantsPublishing, false);
});

test("expanded store-seo rejected review and unsupported brief never become delivery or price promises", async t => {
  const f = fixture(t, valid, {}, "REJECT");
  assert.deepEqual(await f.service.execute("merchant", { ...input, prompt: "Entrega amanhã garantida com o menor preço" }), fallback);
  assert.equal(f.requests.length, 2);
});

test("expanded store-seo a foreign repository identity cannot reach generation", async t => {
  const f = fixture(t, valid); f.prisma.merchant.findUnique = async () => ({ id: "foreign", name: "PRIVATE" });
  await assert.rejects(f.service.execute("merchant", input)); assert.deepEqual(f.requests, []);
});
