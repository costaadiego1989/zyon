import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_MERCHANT_RULES } from "@zyon/shared-types";
import { LLMHypothesisGenerator } from "../../infrastructure/hypothesis-generator.adapter.js";
import { StrategyChatPublisher } from "../../infrastructure/strategy-chat-publisher.js";
import { PrismaCheckoutRepository } from "../../../checkout/infrastructure/prisma/prisma-checkout.repository.js";
import { checkoutSession } from "../../../checkout/__tests__/checkout-test-fixtures.js";
import { digest } from "../../../experiments/domain/services/measurement-plan.js";
import { ChatLlmGatewayService } from "../../../checkout/application/services/chat-llm-gateway.service.js";
import { captureCheckoutChatBaseline } from "../../../checkout/infrastructure/adapters/checkout-chat-baseline-capture.js";
import { checkoutReviewInput } from "../../../checkout/infrastructure/adapters/checkout-semantic-review.js";
import { chatMessageTextHash } from "../../../checkout/application/services/chat-message-identity.js";

const baseline = "Explique apenas fatos atuais do checkout.";
const candidate = { hypothesis_text: "Testar uma orientação preventiva", reasoning: "Ajudar sem solicitar segredos.", expected_lift_percent: 0,
  template: { name: "Ajuda", description: "Proposta para revisão manual", variant_a: { name: "Controle", system_prompt: baseline, weight: 50, is_control: true },
    variant_b: { name: "Proposta", system_prompt: "Oriente: não compartilhe senha nem CVV.", weight: 50, is_control: false } } };
const request = { merchant_id: "m", current_prompt: baseline, past_lessons: [], constraints: { max_discount_percent: 8, allow_free_shipping: false,
  max_running_experiments: 1, merchant_rules: { ...DEFAULT_MERCHANT_RULES, autonomousEngineEnabled: true } },
  observation: { id: "observation", merchant_id: "m", funnel: { conversion_rate: 0.2, total_sessions: 100, completed_order: 20 },
    abandonment: { abandonment_rate: 0.8, top_abandonment_objection: "price" }, cross_sell: { acceptance_rate: 0 }, data_quality: {},
    observation_window_start: "2026-09-01", observation_window_end: "2026-09-08" } } as any;

test("contextual revenue generator reviews the full structured proposal and permits a preventive negation", async t => {
  const env = { ...process.env }, calls: any[] = [];
  Object.assign(process.env, { OPENAI_API_KEY: "synthetic", OPENAI_BASE_URL: "https://provider.invalid/v1" }); delete process.env.DEEPSEEK_API_KEY;
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)); calls.push(body);
    const review = body.messages[0].content.includes('commerce.semantic-review') ? JSON.parse(body.messages[1].content) : undefined;
    return Response.json({ id: "receipt", choices: [{ finish_reason: "stop", message: { content: JSON.stringify(review
      ? { schemaVersion: 1, reviewId: review.reviewId, verdict: "ALLOW", confidence: 1, reason: "SUPPORTED", claims: [] }
      : { schemaVersion: 1, hypothesis: candidate }) } }], usage: { prompt_tokens: 40, completion_tokens: 20, total_tokens: 60 } });
  });
  try {
    const generator = new LLMHypothesisGenerator(), result = await generator.generate(request);
    assert.equal(result.template.variant_b.system_prompt, candidate.template.variant_b.system_prompt); assert.equal(calls.length, 2);
    assert.equal(await generator.review(request, result), true); assert.equal(calls.length, 2);
    const envelope = JSON.parse(calls[1].messages[1].content);
    assert.equal(envelope.scope, "revenue"); assert.equal(envelope.merchantId, "m"); assert.equal(envelope.policy.manualApprovalRequired, true);
    assert.deepEqual(JSON.parse(envelope.candidate), candidate); assert.ok(envelope.facts.some((fact: any) => fact.source === "merchant_policy"));
    result.template.variant_b.system_prompt = "O transporte fica por conta da loja.";
    assert.equal(await generator.review(request, result), false); assert.equal(calls.length, 2);
  } finally { process.env = env; }
});

test("contextual revenue publisher awaits review outside the transaction and cannot bypass a suppressed completion", async t => {
  const env = { ...process.env }; process.env.REVENUE_STRATEGY_CHAT_PUBLICATION_ENABLED = "true";
  let inTransaction = false, reviews = 0, appended = 0; const publications: any[] = [];
  const snapshot = checkoutSession(); snapshot.merchantId = "m"; snapshot.sessionId = "s";
  t.mock.method(PrismaCheckoutRepository.prototype, "getSession", async () => structuredClone(snapshot));
  t.mock.method(PrismaCheckoutRepository.prototype, "appendChatExchange", async () => { appended++; throw Error("MUST_NOT_APPEND"); });
  const input = { merchantId: "m", sessionId: "s", turnId: "turn", claim: { requestId: "request", requestHash: "hash" }, userMessage: "Ajuda",
    result: { content: "Não compartilhe senha ou CVV.", toolCalls: [] } };
  const turn = { id: "turn", chatRequestId: "request", publicationPolicy: "text_only_no_personalization_v1",
    completion: { responseHash: digest(input.result), decision: "suppressed", publication: null }, assignment: { sessionId: "s", execution: { contract: {} } } };
  const tx = { $queryRaw: async () => [{ now: new Date("2030-01-01") }], strategyTurn: { findFirst: async () => turn }, checkoutSession: { findUniqueOrThrow: async () => ({}) },
    checkoutChatRequest: { findFirst: async () => ({ id: "request", status: "processing", buyerMessageHash: chatMessageTextHash(input.userMessage) }) },
    strategyTurnPublication: { create: async ({ data }: any) => { publications.push(data); return data; } } };
  const prisma = { ...tx, $transaction: async (work: any) => { inTransaction = true; try { return await work(tx); } finally { inTransaction = false; } } };
  try {
    const publisher = new StrategyChatPublisher(prisma as never, async () => new Date("2030-01-01"), async value => {
      reviews++; assert.equal(inTransaction, false); assert.equal(value.envelope.merchantId, "m");
      assert.equal(value.envelope.sessionId, "s"); assert.equal(value.envelope.candidate, input.result.content);
      return { allowed: true, reviewId: "labelled-fixture" };
    }, checkoutReviewInput);
    const result = await publisher.publish(input);
    assert.equal(reviews, 1); assert.equal(appended, 0); assert.equal(result.status, "suppressed");
    assert.equal(publications[0].decision, "suppressed"); assert.equal(publications[0].reason, "completion_suppressed");
  } finally { process.env = env; }
});

test("contextual revenue rejects an unsupported proposal without failover, cache or persistence", async t => {
  const env = { ...process.env }, calls: any[] = [];
  Object.assign(process.env, { OPENAI_API_KEY: "synthetic", DEEPSEEK_API_KEY: "synthetic" });
  t.mock.method(globalThis, "fetch", async (_url: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)); calls.push(body);
    const review = body.messages[0].content.includes("commerce.semantic-review") ? JSON.parse(body.messages[1].content) : undefined;
    return Response.json({ usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 }, choices: [{ finish_reason: "stop", message: {
      content: JSON.stringify(review ? { schemaVersion: 1, reviewId: review.reviewId, verdict: "REJECT", confidence: 1,
        reason: "UNSUPPORTED_CLAIM", claims: [] } : { schemaVersion: 1, hypothesis: { ...candidate, reasoning: "O transporte fica por conta da loja." } }) } }] });
  });
  try { await assert.rejects(new LLMHypothesisGenerator().generate(request), /semantic_review_rejected/);
    assert.equal(calls.length, 2); assert.equal(calls[1].tools, undefined);
  } finally { process.env = env; }
});

test("contextual revenue pinned review preserves the captured route and measured usage without another attempt", async () => {
  const env = { ...process.env }; const calls: any[] = [];
  Object.assign(process.env, { REVENUE_CHECKOUT_CONTRACT_ENABLED: "true", CHECKOUT_BEHAVIOR_REVISION: "a".repeat(40),
    CHECKOUT_LLM_PROVIDER: "openai", OPENAI_API_KEY: "synthetic", OPENAI_MODEL: "pinned-model", OPENAI_BASE_URL: "https://provider.invalid/v1" });
  try {
    const recipe = captureCheckoutChatBaseline({ merchantId: "m", merchantName: "Loja", rules: { normal: [], paymentFailed: [] }, settingsHash: "s", policyHash: "p" })!;
    const envelope = checkoutReviewInput({ merchantId: "m", sessionId: "s", brandVoice: "friendly", userMessage: "Ajuda" }, "N?o compartilhe senha ou CVV.");
    const gateway = new ChatLlmGatewayService((async (_url, init) => {
      const body = JSON.parse(String(init?.body)); calls.push(body); const value = JSON.parse(body.messages[1].content);
      return Response.json({ model: "pinned-model", id: "review-receipt", usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
        choices: [{ finish_reason: "stop", message: { content: JSON.stringify({ schemaVersion: 1, reviewId: value.reviewId,
          verdict: "ALLOW", confidence: 1, reason: "SUPPORTED", claims: [] }) } }] });
    }) as typeof fetch);
    const result = await gateway.reviewPinnedText("m", recipe, envelope);
    assert.equal(result.decision.allowed, true); assert.deepEqual(result.evidence.usage, { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 });
    assert.equal(result.evidence.providerEventId, "review-receipt"); assert.equal(calls.length, 1); assert.equal(calls[0].tools, undefined);
    process.env.CHECKOUT_BEHAVIOR_REVISION = "b".repeat(40);
    const stale = await gateway.reviewPinnedText("m", recipe, envelope);
    assert.equal(stale.decision.allowed, false); assert.equal(stale.evidence.outcome, "provider_not_dispatched"); assert.equal(calls.length, 1);
  } finally { process.env = env; }
});
