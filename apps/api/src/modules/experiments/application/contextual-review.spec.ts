import test from "node:test";
import assert from "node:assert/strict";
import { CreateExperimentUseCase } from "./use-cases/create-experiment.use-case.js";
import { UpdateExperimentUseCase } from "./use-cases/update-experiment.use-case.js";
import { StartExperimentUseCase } from "./use-cases/start-experiment.use-case.js";
import { PromptExperimentEntity } from "../domain/entities/prompt-experiment.entity.js";
const input = { merchant_id: "m", name: "Ajuda", variants: [
  { name: "Controle", system_prompt: "Explique somente os fatos atuais.", weight: 50, is_control: true },
  { name: "Orientação", system_prompt: "Não compartilhe senha ou CVV.", weight: 50, is_control: false },
] };

for (const operation of ["create", "update", "start"] as const) {
  test(`contextual prompts ${operation} rejects before persistence and outbox`, async () => {
    const entity = PromptExperimentEntity.create(input), saved: unknown[] = [], events: unknown[] = [];
    const repo = { findRunning: async () => null, findById: async () => entity, save: async (value: unknown) => { saved.push(value); } };
    const reviewer = { prepare: async () => { throw Error("EXPERIMENT_SEMANTIC_REVIEW_REQUIRED"); }, assertCurrent: async () => {} };
    const outbox = { appendOutbox: async (event: unknown) => { events.push(event); } };
    const action = operation === "create" ? () => new CreateExperimentUseCase(repo as never, outbox as never, reviewer as never).execute(input)
      : operation === "update" ? () => new UpdateExperimentUseCase(repo as never, reviewer as never).execute({ ...input, experiment_id: entity.id })
      : () => new StartExperimentUseCase(repo as never, outbox as never, reviewer as never).execute({ merchant_id: "m", experiment_id: entity.id });
    await assert.rejects(action(), /EXPERIMENT_SEMANTIC_REVIEW_REQUIRED/);
    assert.deepEqual(saved, []); assert.deepEqual(events, []); assert.equal(entity.status, "draft");
  });
}

test("contextual prompts accept preventive negation as a draft without activation", async () => {
  const saved: PromptExperimentEntity[] = [], events: any[] = [], reviewed: any[] = [];
  const reviewer = { prepare: async (...value: unknown[]) => { reviewed.push(value); return {}; }, assertCurrent: async () => {} };
  const repo = { findRunning: async () => null, save: async (value: PromptExperimentEntity) => { saved.push(value); } };
  const result = await new CreateExperimentUseCase(repo as never, { appendOutbox: async (event: any) => { events.push(event); } } as never, reviewer as never).execute(input);
  assert.equal(reviewed.length, 1); assert.equal(reviewed[0][0], "m");
  assert.equal(result.status, "draft"); assert.equal(saved[0].status, "draft"); assert.equal(saved[0].variants[1].system_prompt, input.variants[1].system_prompt);
  assert.equal(events.length, 1); assert.equal(events[0].event_type, "experiment.created");
  assert.equal(PromptExperimentEntity.create(input).status, "draft", "domain remains a synchronous offline entity");
});

test("contextual prompts reject a context change after review without saving a draft", async () => {
  let saves = 0;
  const reviewer = { prepare: async () => ({}), assertCurrent: async () => { throw Error("EXPERIMENT_REVIEW_STALE"); } };
  const repo = { findRunning: async () => null, save: async () => { saves++; } };
  await assert.rejects(new CreateExperimentUseCase(repo as never, { appendOutbox: async () => assert.fail("no event") } as never, reviewer as never).execute(input), /EXPERIMENT_REVIEW_STALE/);
  assert.equal(saves, 0);
});
import { PromptPreparationReviewService } from "./prompt-preparation-review.service.js";
import { ExperimentActivationService } from "./experiment-activation.service.js";

test("contextual prompts without an injected structured provider cannot prepare a receipt or make a provider call", async t => {
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => { calls++; return Response.json({}); });
  const prisma = { merchantRule: { findUnique: async () => ({ merchantId: "m" }) },
    checkoutSetting: { findUnique: async () => ({ merchantId: "m", mode: "conversational" }) } };
  const reviewer = new PromptPreparationReviewService(prisma as never);
  await assert.rejects(reviewer.prepare("m", "experiment", input), { message: "EXPERIMENT_SEMANTIC_REVIEW_REQUIRED" });
  assert.equal(calls, 0);
});

function policyFixture(verdict: "ALLOW" | "REJECT" = "ALLOW") {
  const envelopes: any[] = []; const rules = { merchantId: "m", maxDiscountPercent: 8, allowFreeShipping: false };
  const prisma = { merchantRule: { findUnique: async () => rules }, checkoutSetting: { findUnique: async () => ({ merchantId: "m", mode: "conversational" }) } };
  const chat = { completeStructured: async (request: any) => {
    const envelope = JSON.parse(request.messages[1].content); envelopes.push(envelope);
    return { content: JSON.stringify({ schemaVersion: 1, reviewId: envelope.reviewId, verdict, confidence: 1,
      reason: verdict === "ALLOW" ? "SUPPORTED" : "UNSUPPORTED_CLAIM", claims: [] }), finishReason: "stop", usageKnown: true,
      usage: { promptTokens: 20, completionTokens: 10, totalTokens: 30 } };
  } };
  return { service: new PromptPreparationReviewService(prisma as never, chat as never), rules, envelopes };
}

test("contextual prompts review sends current tenant policy and binds its receipt to candidate and context", async () => {
  const f = policyFixture(), candidate = structuredClone(input);
  const receipt = await f.service.prepare("m", "experiment", candidate);
  assert.equal(f.envelopes.length, 1); assert.equal(f.envelopes[0].scope, "experiments"); assert.equal(f.envelopes[0].kind, "prompt");
  assert.equal(f.envelopes[0].policy.grantsActivation, false); assert.equal(f.envelopes[0].policy.manualApprovalRequired, true);
  assert.deepEqual(JSON.parse(f.envelopes[0].candidate), candidate); assert.equal(f.envelopes[0].facts[0].value.rules.allowFreeShipping, false);
  await f.service.assertCurrent(receipt, "m", "experiment", candidate);
  await assert.rejects(f.service.assertCurrent({}, "m", "experiment", candidate), /REVIEW_STALE/);
  await assert.rejects(f.service.assertCurrent(receipt, "other", "experiment", candidate), /REVIEW_STALE/);
  await assert.rejects(f.service.assertCurrent(receipt, "m", "other", candidate), /REVIEW_STALE/);
  await assert.rejects(f.service.assertCurrent(receipt, "m", "experiment", { ...candidate, name: "changed" }), /REVIEW_STALE/);
  f.rules.maxDiscountPercent = 5;
  await assert.rejects(f.service.assertCurrent(receipt, "m", "experiment", candidate), /REVIEW_STALE/);
  assert.equal(f.envelopes.length, 1);
});

test("contextual prompts review rejects a labelled unsupported instruction and foreign policy without another call", async () => {
  const f = policyFixture("REJECT");
  await assert.rejects(f.service.prepare("m", "experiment", input), /SEMANTIC_REVIEW_REQUIRED/);
  assert.equal(f.envelopes.length, 1);
  await assert.rejects(f.service.prepare("foreign", "experiment", input), /POLICY_UNAVAILABLE/);
  assert.equal(f.envelopes.length, 1);
});

for (const outcome of ["approved", "stale", "rejected"] as const) {
  test(`contextual prompts activation ${outcome} preserves human approval and rechecks after review`, async () => {
    let inTransaction = false, approvals = 0, updates = 0, events = 0, reviews = 0;
    const experiment = { id: "exp", merchantId: "m", name: "Ajuda", description: "", status: "draft", startedAt: null,
      updatedAt: new Date("2030-01-01"), variants: input.variants.map((v, i) => ({ id: String(i), name: v.name,
        systemPrompt: v.system_prompt, weight: v.weight, isControl: v.is_control })) };
    const tx = { $queryRaw: async () => [{ id: "exp" }], promptExperiment: { findFirst: async () => experiment, count: async () => 0,
      update: async () => { updates++; } }, experimentMeasurementPlan: { findFirst: async () => null },
      revenueAnalysisSchedule: { findUnique: async () => null }, merchantTeamMember: { findUnique: async () => ({ role: "OWNER", user: { disabledAt: null } }) },
      experimentActivationApproval: { findUnique: async () => null, create: async ({ data }: any) => { approvals++; return data; } },
      outboxMessage: { create: async () => { events++; } } };
    const prisma = { ...tx, $transaction: async (work: any) => { inTransaction = true; try { return await work(tx); } finally { inTransaction = false; } } };
    const reviewer = { prepare: async () => { reviews++; assert.equal(inTransaction, false);
      if (outcome === "rejected") throw Error("EXPERIMENT_SEMANTIC_REVIEW_REQUIRED"); return {}; },
      assertCurrent: async () => { assert.equal(inTransaction, true); if (outcome === "stale") throw Error("EXPERIMENT_REVIEW_STALE"); } };
    const service = new ExperimentActivationService(prisma as never, reviewer as never);
    const actor = { kind: "human", tenantId: "m", userId: "owner", email: "owner@example.test", role: "owner" } as const;
    const command = { expected_review_hash: (await service.review("m", "exp")).reviewHash, request_key: "request-key", acknowledged: true as const };
    await assert.rejects(service.activate({ ...actor, kind: "service" } as never, "exp", command), /HUMAN_APPROVAL_REQUIRED/); assert.equal(reviews, 0);
    if (outcome === "approved") {
      const approval = await service.activate(actor, "exp", command); assert.equal(approval.actorUserId, "owner"); assert.equal(approval.reviewHash, command.expected_review_hash);
    } else await assert.rejects(service.activate(actor, "exp", command), outcome === "stale" ? /REVIEW_STALE/ : /SEMANTIC_REVIEW_REQUIRED/);
    assert.equal(reviews, 1); assert.equal(approvals, outcome === "approved" ? 1 : 0);
    assert.equal(updates, outcome === "approved" ? 1 : 0); assert.equal(events, outcome === "approved" ? 1 : 0);
  });
}
