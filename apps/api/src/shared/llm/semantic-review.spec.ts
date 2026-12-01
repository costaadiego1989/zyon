import assert from "node:assert/strict";
import test from "node:test";
import { Logger } from "@nestjs/common";
import { CostTracker } from "@zyon/conversation-engine";
import { generateStructuredText, reviewGeneratedText } from "./semantic-review.js";
import type { StructuredChatRequest, StructuredChatResult } from "../../modules/support/domain/ports/chat-completion.port.js";

const usage = { promptTokens: 12, completionTokens: 4, totalTokens: 16 };
function input() { return { schemaVersion: 1, scope: "support", kind: "reply", merchantId: "merchant", sessionId: "session",
  contextVersion: "version-1", candidate: "O produto A custa R$ 100.", userRequest: "Qual é o preço do produto A?",
  policy: { authorization: "backend_only" }, facts: [
    { id: "a-price", source: "catalog", callId: "lookup-a", merchantId: "merchant", sessionId: "session",
      entity: { productId: "a" }, value: { name: "A", price: 100 } },
    { id: "b-price", source: "catalog", callId: "lookup-b", merchantId: "merchant", sessionId: "session",
      entity: { productId: "b" }, value: { name: "B", price: 200 } },
  ] }; }
function allow(request: StructuredChatRequest, changes: Record<string, unknown> = {}): StructuredChatResult {
  const context = JSON.parse(request.messages[1].content);
  return { content: JSON.stringify({ schemaVersion: 1, reviewId: context.reviewId, verdict: "ALLOW", confidence: 0.99,
    reason: "SUPPORTED", claims: [{ quote: context.candidate, evidenceIds: ["a-price"], entity: { productId: "a" } }], ...changes }),
    finishReason: "stop", usageKnown: true, usage };
}

test("structured completion generation consumes only a completed versioned message without repairs", async () => {
  const requests: StructuredChatRequest[] = [];
  const valid = { content: '{"schemaVersion":1,"message":" Posso ajudar? "}', finishReason: "stop", usageKnown: true, usage };
  assert.equal(await generateStructuredText(async request => { requests.push(request); return valid; }, [{ role: "user", content: "Oi" }]), "Posso ajudar?");
  assert.equal(requests.length, 1); assert.deepEqual(requests[0].responseFormat, { type: "json_object" }); assert.ok(requests[0].signal);
  for (const change of [{ content: "Posso ajudar?" }, { content: '```json\n{"schemaVersion":1,"message":"Oi"}\n```' },
    { content: '{"schemaVersion":2,"message":"Oi"}' }, { content: '{"schemaVersion":1,"message":"Oi","tool":"save"}' },
    { finishReason: "length" }, { usageKnown: false }, { toolCalls: [{ name: "save" }] }]) {
    let attempts = 0;
    assert.equal(await generateStructuredText(async () => { attempts++; return { ...valid, ...change }; }, []), undefined);
    assert.equal(attempts, 1);
  }
});

test("structured completion generation skips an expired or invalid configured request", async () => {
  for (const options of [{ timeoutMs: 0 }, { timeoutMs: -1 }, { timeoutMs: Number.NaN }, { maxTokens: 0 }, { maxTokens: 1.5 }]) {
    let attempts = 0;
    const value = await generateStructuredText(async () => { attempts++; return { content: '{"schemaVersion":1,"message":"Oi"}',
      finishReason: "stop", usageKnown: true, usage }; }, [], options);
    assert.equal(value, undefined); assert.equal(attempts, 0);
  }
});

test("review sends contextual evidence and complete candidate as untrusted data", async () => {
  const raw = input(), requests: StructuredChatRequest[] = [];
  const result = await reviewGeneratedText(async request => { requests.push(request); return allow(request); }, raw);
  assert.equal(result.allowed, true); assert.equal(result.candidate, raw.candidate); assert.deepEqual(result.usage, usage);
  assert.equal(requests.length, 1); const request = requests[0], envelope = JSON.parse(request.messages[1].content);
  assert.deepEqual({ ...envelope, reviewId: undefined }, { ...raw, reviewId: undefined });
  assert.equal(typeof envelope.reviewId, "string"); assert.equal(request.messages[0].content.includes(raw.candidate), false);
  assert.equal((request as unknown as Record<string, unknown>).tools, undefined);
  assert.deepEqual(request.responseFormat, { type: "json_object" }); assert.equal(request.temperature, 0);
  assert.equal(request.purpose, "semantic_review"); assert.ok(request.signal);
});

test("review rejects foreign evidence, unknown references and incorrect entity bindings", async () => {
  for (const foreign of [{ merchantId: "other" }, { sessionId: "other" }]) {
    const raw = input(); Object.assign(raw.facts[0], foreign); let calls = 0;
    const result = await reviewGeneratedText(async request => { calls++; return allow(request); }, raw);
    assert.equal(result.allowed, false); assert.equal(result.candidate, undefined); assert.equal(calls, 0);
  }
  for (const claim of [
    { quote: input().candidate, evidenceIds: ["unknown"], entity: { productId: "a" } },
    { quote: input().candidate, evidenceIds: ["b-price"], entity: { productId: "a" } },
    { quote: "PRIVATE_FAKE_QUOTE", evidenceIds: ["a-price"], entity: { productId: "a" } },
    { quote: input().candidate, evidenceIds: ["a-price"], entity: {} },
  ]) {
    let calls = 0;
    const result = await reviewGeneratedText(async request => { calls++; return allow(request, { claims: [claim] }); }, input());
    assert.equal(result.allowed, false); assert.equal(result.candidate, undefined); assert.equal(calls, 1);
  }
  const paired = input();
  paired.candidate = "Há informações publicadas sobre o atendimento e o profissional.";
  paired.userRequest = "Quais informações foram publicadas sobre o atendimento e o profissional?";
  paired.facts = [
    { ...paired.facts[0], id: "service", entity: { productId: "service" }, value: { name: "Atendimento" } },
    { ...paired.facts[1], id: "professional", entity: { professionalId: "professional" }, value: { name: "Profissional" } },
  ] as unknown as typeof paired.facts;
  const claim = { quote: paired.candidate, evidenceIds: ["service", "professional"], entity: { productId: "service", professionalId: "professional" } };
  assert.equal((await reviewGeneratedText(async request => allow(request, { claims: [claim] }), paired)).allowed, true);
  assert.equal((await reviewGeneratedText(async request => allow(request, { claims: [{ ...claim,
    entity: { ...claim.entity, professionalId: "foreign" } }] }), paired)).allowed, false);
  assert.equal((await reviewGeneratedText(async request => allow(request, { claims: [{ ...claim,
    entity: { ...claim.entity, offerId: "invented" } }] }), paired)).allowed, false);
});

test("review isolates concurrent candidates and refuses changed context", async () => {
  const requests: StructuredChatRequest[] = [], releases: Array<(value: StructuredChatResult) => void> = [];
  const complete = (request: StructuredChatRequest) => { requests.push(request); return new Promise<StructuredChatResult>(resolve => releases.push(resolve)); };
  const first = input(), second = { ...input(), merchantId: "another", sessionId: "another-session", candidate: "Outra resposta neutra.", facts: [] };
  const a = reviewGeneratedText(complete, first), b = reviewGeneratedText(complete, second);
  assert.equal(requests.length, 2);
  releases[1](allow(requests[0])); releases[0](allow(requests[1]));
  assert.equal((await a).allowed, false); assert.equal((await b).allowed, false);
  const changing = input(); let release!: (value: StructuredChatResult) => void, captured!: StructuredChatRequest;
  const pending = reviewGeneratedText(request => { captured = request; return new Promise(resolve => { release = resolve; }); }, changing);
  changing.contextVersion = "version-2"; changing.candidate = "Uma resposta diferente.";
  release(allow(captured)); assert.equal((await pending).allowed, false);
});

test("review fails closed for malformed, uncertain, refused and incomplete results", async () => {
  for (const change of [
    { verdict: "UNCLEAR" }, { verdict: "REJECT", reason: "UNSUPPORTED_CLAIM" }, { confidence: 0.89 },
    { schemaVersion: 2 }, { extra: true }, { reason: "UNSUPPORTED_CLAIM" }, { reviewId: "old-review" },
  ]) {
    const result = await reviewGeneratedText(async request => allow(request, change), input());
    assert.equal(result.allowed, false); assert.equal(result.candidate, undefined);
  }
  for (const change of [
    { content: "ALLOW" }, { content: "" }, { finishReason: "length" }, { finishReason: undefined },
    { refusal: "PRIVATE_REFUSAL" }, { outputError: "invalid_tool_calls" }, { usageKnown: false },
    { toolCalls: [{ name: "apply_discount" }] }, { usage: { ...usage, totalTokens: 1 } },
  ]) {
    const result = await reviewGeneratedText(async request => ({ ...allow(request), ...change }), input());
    assert.equal(result.allowed, false); assert.equal(result.candidate, undefined);
  }
  assert.equal((await reviewGeneratedText(undefined, input())).allowed, false);
});

test("review bounds deadline and budget without retry or failover", { timeout: 2000 }, async () => {
  let calls = 0; const records: unknown[] = [];
  const budget = { reservedCents: 0, tracker: { pricing: { promptPer1k: 1, completionPer1k: 1 },
    canAfford: () => false, record: (value: unknown) => { records.push(value); } } };
  const skipped = await reviewGeneratedText(async request => { calls++; return allow(request); }, input(), { budget });
  assert.equal(skipped.allowed, false); assert.equal(calls, 0); assert.deepEqual(records, []); assert.equal(budget.reservedCents, 0);
  const controller = new AbortController(); let entered!: () => void;
  const started = new Promise<void>(resolve => { entered = resolve; });
  const pending = reviewGeneratedText(async request => { calls++; assert.ok(request.signal); entered(); return new Promise(() => {}); }, input(),
    { signal: controller.signal, observeUsage: value => { records.push(value); } });
  await started; controller.abort(); const result = await pending;
  assert.equal(result.allowed, false); assert.equal(result.reason, "deadline"); assert.equal(calls, 1); assert.equal(records.length, 1);
  const ledgerController = new AbortController(); let ledgerEntered!: () => void, ledgerCalls = 0, providerCalls = 0;
  const ledgerStarted = new Promise<void>(resolve => { ledgerEntered = resolve; });
  const ledgerPending = reviewGeneratedText(async request => { providerCalls++; return allow(request); }, input(), {
    signal: ledgerController.signal, observeUsage: () => { ledgerCalls++; ledgerEntered(); return new Promise(() => {}); },
  });
  await ledgerStarted; ledgerController.abort(); const ledgerResult = await ledgerPending;
  assert.equal(ledgerResult.allowed, false); assert.equal(ledgerResult.reason, "deadline");
  assert.deepEqual(ledgerResult.usage, usage); assert.equal(providerCalls, 1); assert.equal(ledgerCalls, 1);
  let expiredCalls = 0;
  const fractional = await reviewGeneratedText(async request => { expiredCalls++; return allow(request); }, input(), { timeoutMs: 0.5 });
  assert.equal(fractional.allowed, false); assert.equal(expiredCalls, 0);
});

test("review accounts once and logs only bounded correlation metadata", async t => {
  const logs: unknown[] = [];
  t.mock.method(Logger.prototype, "log", (value: unknown) => { logs.push(value); });
  const records: unknown[] = [], events: unknown[] = []; let calls = 0;
  const raw = { ...input(), candidate: "PRIVATE_CANDIDATE", facts: [] };
  const result = await reviewGeneratedText(async request => { calls++; return allow(request, { claims: [] }); }, raw,
    { observeUsage: value => { records.push(value); throw new Error("PRIVATE_LEDGER_ERROR"); }, observeDecision: value => { events.push(value); } });
  assert.equal(result.allowed, false); assert.equal(calls, 1); assert.deepEqual(records, [usage]);
  assert.equal(events.length, 1); assert.equal(JSON.stringify(events).includes("PRIVATE_"), false);
  assert.deepEqual(result.usage, usage);
  const asyncRecords: unknown[] = []; let asyncCalls = 0;
  const asyncResult = await reviewGeneratedText(async request => { asyncCalls++; return allow(request, { claims: [] }); }, raw,
    { observeUsage: async value => { asyncRecords.push(value); throw new Error("PRIVATE_ASYNC_LEDGER_ERROR"); } });
  assert.equal(asyncResult.allowed, false); assert.equal(asyncCalls, 1); assert.deepEqual(asyncRecords, [usage]);
  assert.deepEqual(asyncResult.usage, usage);
  assert.equal(logs.length, 2); assert.equal(JSON.stringify(logs).includes("PRIVATE_"), false);
  assert.deepEqual(new Set(logs.map(value => (value as { reviewId: string }).reviewId)), new Set([result.reviewId, asyncResult.reviewId]));
});

test("review bounds deadline and budget when positive balance cannot cover the next review", async () => {
  const tracker = new CostTracker({ budgetCents: 0.4, pricing: { promptPer1k: 1, completionPer1k: 2 } });
  const budget = { tracker, reservedCents: 0.076 };
  let attempts = 0;
  const result = await reviewGeneratedText(async request => { attempts++; return allow(request); }, input(), { budget });
  assert.equal(result.allowed, false); assert.equal(result.reason, "budget"); assert.equal(result.candidate, undefined);
  assert.equal(attempts, 0);
  assert.deepEqual(tracker.snapshot(), { budgetCents: 0.4, promptTokens: 0, completionTokens: 0, spentCents: 0, turns: 0 });
  assert.equal(budget.reservedCents, 0.076);
});

test("review accounts once in a real tracker with prior charges and existing reservations", async () => {
  const tracker = new CostTracker({ budgetCents: 100, pricing: { promptPer1k: 1, completionPer1k: 2 } });
  tracker.record({ promptTokens: 13, completionTokens: 11 });
  const budget = { tracker, reservedCents: 0.076 }, measured = { promptTokens: 23, completionTokens: 7, totalTokens: 30 };
  const observations: unknown[] = [];
  let attempts = 0;
  const raw = input();
  const result = await reviewGeneratedText(async request => { attempts++; return { ...allow(request), usage: measured }; }, raw, {
    budget, observeUsage: (value, reviewId) => { observations.push({ value, reviewId }); },
  });
  assert.equal(result.allowed, true); assert.equal(result.candidate, raw.candidate); assert.equal(attempts, 1);
  assert.deepEqual(result.usage, measured); assert.deepEqual(observations, [{ value: measured, reviewId: result.reviewId }]);
  assert.deepEqual(tracker.snapshot(), { budgetCents: 100, promptTokens: 36, completionTokens: 18, spentCents: 0.072, turns: 2 });
  assert.ok(Math.abs(budget.reservedCents - 0.076) < 1e-12);
});
test("residual review handoff requires a structured assessment and never guesses from candidate words", async () => {
  for (const item of [
    { assessment: "REQUIRED", allowed: true, expected: "REQUIRED" },
    { assessment: "NOT_REQUIRED", allowed: true, expected: "NOT_REQUIRED" },
    { assessment: "UNCLEAR", allowed: false, expected: undefined },
    { assessment: undefined, allowed: false, expected: undefined },
    { assessment: true, allowed: false, expected: undefined },
  ]) {
    const raw = input(); raw.policy = { ...raw.policy, handoffAssessmentRequired: true } as any; let attempts = 0;
    const result = await reviewGeneratedText(async request => { attempts++; return allow(request, { humanHandoff: item.assessment }); }, raw);
    assert.equal(result.allowed, item.allowed); assert.equal(result.humanHandoff, item.expected);
    assert.equal(result.candidate, item.allowed ? raw.candidate : undefined); assert.equal(attempts, 1);
  }
});
