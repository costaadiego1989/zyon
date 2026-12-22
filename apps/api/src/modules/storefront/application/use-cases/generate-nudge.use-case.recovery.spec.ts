import assert from "node:assert/strict";
import test from "node:test";
import { randomUUID } from "node:crypto";
import type { IdleChannel, IdlePolicy } from "@zyon/shared-types";
import { GenerateNudgeUseCase } from "./generate-nudge.use-case.js";
import type { NudgeCopyInput } from "../../domain/ports/conversation.port.js";

const request = { merchantId: "shop", channel: "storefront" as const, stage: "cart" as const, expectedRevision: 1 };

function fixture(policies: Partial<Record<IdleChannel, IdlePolicy>>) {
  const calls: NudgeCopyInput[] = [];
  const identity = { tone: "friendly", persona: "Com calma" };
  const options = { fail: false, experiment: 0, beforeReturn: () => {} };
  const port = { generateNudge: async (context: NudgeCopyInput) => {
    calls.push(context);
    options.beforeReturn();
    if (options.fail) throw new Error("offline");
    return { schemaVersion: 1, merchantId: context.merchantId, requestId: context.reviewRequestId,
      reviewId: randomUUID(), offerIndex: null, message: context.stage === "cart" ? "Vamos revisar o carrinho?" : "Quer comparar opções?" };
  } };
  const prisma = {
    checkoutSetting: { findUnique: async ({ where }: { where: { merchantId: string } }) => {
      assert.deepEqual(where, { merchantId: request.merchantId });
      return { interventionPolicy: { idlePolicies: structuredClone(policies) } };
    } },
    promptExperiment: { findFirst: async () => { options.experiment++; return { variants: [{ weight: 1, systemPrompt: "promo" }] }; } },
  };
  const useCase = new GenerateNudgeUseCase(port as never, prisma as never, undefined, undefined, undefined,
    { findForMerchant: async merchant => {
      assert.equal(merchant, request.merchantId);
      return { identity: { ...identity }, checkoutSettings: {} };
    } });
  return { calls, options, identity, useCase };
}

test("Zyon_IDL_05", async () => {
  const text = "Revisamos juntos? 🛍".padEnd(301, "!");
  const f = fixture({ storefront: { mode: "fixed", revision: 1, text }, whatsapp: { mode: "fixed", revision: 2, text: "Tudo bem?" } });
  assert.deepEqual(await f.useCase.executeIdle(request), { message: text, revision: 1, stage: "cart" });
  assert.deepEqual(await f.useCase.executeIdle({ ...request, channel: "whatsapp", expectedRevision: 2 }),
    { message: "Tudo bem?", revision: 2, stage: "cart" });
  assert.equal(f.calls.length, 0);
  assert.equal(f.options.experiment, 0);
});

test("Zyon_IDL_08", async () => {
  const f = fixture({ storefront: { mode: "ai", tone: "direct", revision: 1 },
    whatsapp: { mode: "ai", tone: "custom", customTone: "Muito breve", revision: 1 } });
  for (const channel of ["storefront", "whatsapp"] as const) {
    const result = await f.useCase.executeIdle({ ...request, channel });
    assert.deepEqual(result, { message: "Vamos revisar o carrinho?", revision: 1, stage: "cart" });
    const context = f.calls.at(-1)!;
    assert.equal(context.idleChannel, channel);
    assert.equal(context.agentTone, channel === "storefront" ? "direct" : "Muito breve");
    assert.equal(context.experimentSystemPrompt, undefined);
    assert.equal(context.fallback, "Posso ajudar você a revisar a compra?");
    assert.deepEqual(context.availableOffers, []);
  }
  assert.equal(f.options.experiment, 0);
});

test("Zyon_IDL_09", async () => {
  const f = fixture({ whatsapp: { mode: "ai", tone: "inherit", revision: 1 } });
  const scope = { ...request, channel: "whatsapp", stage: "browsing" } as const;
  assert.deepEqual(await f.useCase.executeIdle(scope), { message: "Quer comparar opções?", revision: 1, stage: "browsing" });
  assert.equal(f.calls[0].agentTone, "friendly · Com calma");
  assert.equal(f.calls[0].stage, "browsing");
  assert.equal(f.calls[0].fallback, "Posso ajudar você a escolher?");
  f.options.fail = true;
  assert.equal((await f.useCase.executeIdle(scope)).message, "Posso ajudar você a escolher?");
  assert.equal((await f.useCase.executeIdle({ ...scope, stage: "cart" })).message, "Posso ajudar você a revisar a compra?");
});

test("obsolete policy or inherited style suppresses even the stage fallback", async () => {
  const policy = { mode: "ai", tone: "inherit", revision: 1 } as const;
  const policies = { storefront: { ...policy, revision: 1 } };
  const f = fixture(policies);
  await assert.rejects(f.useCase.executeIdle({ ...request, expectedRevision: 0 }), /idle_revision_conflict/);
  assert.equal(f.calls.length, 0);
  f.options.beforeReturn = () => { f.identity.persona = "formal"; };
  await assert.rejects(f.useCase.executeIdle(request), /idle_revision_conflict/);
  f.options.beforeReturn = () => { policies.storefront.revision++; };
  f.options.fail = true;
  await assert.rejects(f.useCase.executeIdle(request), /idle_revision_conflict/);
  assert.equal(f.calls.length, 2);
});

test("legacy keeps the WhatsApp message and the storefront experiment in their own channel", async () => {
  const f = fixture({});
  const legacy = { ...request, expectedRevision: 0 };
  assert.equal((await f.useCase.executeIdle({ ...legacy, channel: "whatsapp" })).message,
    "Quer ajuda para conferir os itens do carrinho ou tirar uma dúvida antes de finalizar?");
  assert.equal(f.calls.length, 0);
  assert.equal((await f.useCase.executeIdle(legacy)).message, "Vamos revisar o carrinho?");
  assert.equal(f.calls[0].experimentSystemPrompt, "promo");
  assert.equal(f.calls[0].idleChannel, undefined);
});
