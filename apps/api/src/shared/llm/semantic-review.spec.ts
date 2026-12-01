import assert from "node:assert/strict";
import test from "node:test";
import { reviewGeneratedText } from "./semantic-review.js";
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

test("review bounds deadline and budget without retry or failover", async () => {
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
});

test("review accounts once and logs only bounded correlation metadata", async () => {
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
});
