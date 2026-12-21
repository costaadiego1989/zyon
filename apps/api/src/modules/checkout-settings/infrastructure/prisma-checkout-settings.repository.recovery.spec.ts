import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { OptimisticConcurrencyError } from "../../../shared/http/http-contract.errors.js";
import { checkoutSettingsDatabase } from "../__tests__/checkout-settings-database.js";
import { UpdateCheckoutSettingsUseCase } from "../application/checkout-settings.use-cases.js";
import { CheckoutSettingsEntity } from "../domain/entities/checkout-settings.entity.js";
import { idlePolicyFor } from "../domain/idle-policy.js";
import { PrismaCheckoutSettingsRepository } from "./prisma-checkout-settings.repository.js";

async function setup(t: TestContext) {
  const { prisma } = await checkoutSettingsDatabase(t);
  const repo = new PrismaCheckoutSettingsRepository(prisma);
  const settings = CheckoutSettingsEntity.createDefault({ merchantId: "store-a" }).snapshot();
  settings.triggerRules.find(r => r.trigger === "idle_30_seconds")!.message = "Ajudo na escolha?";
  Object.assign(settings.interventionPolicy, { idleSeconds: 350, cooldownSeconds: 90, maxInterventionsPerSession: 2 });
  const legacy = await repo.save(settings);
  return { repo, legacy, update: new UpdateCheckoutSettingsUseCase(repo) };
}

const fixed = { channel: "storefront", mode: "fixed", text: "Tudo certo?", expectedRevision: 0 } as const;
const ai = { channel: "whatsapp", mode: "ai", tone: "premium", expectedRevision: 0 } as const;

test("Zyon_IDL_12", async t => {
  const { repo, legacy, update } = await setup(t);
  const saved = await update.execute("store-a", { mode: "proactive" }, legacy.updatedAt);
  for (const policy of [legacy.interventionPolicy, saved.interventionPolicy]) {
    assert.equal(policy.idlePolicies, undefined);
    assert.deepEqual(idlePolicyFor(policy, "storefront"), { mode: "legacy", revision: 0 });
    assert.deepEqual(idlePolicyFor(policy, "whatsapp"), { mode: "legacy", revision: 0 });
  }
  assert.deepEqual(saved.triggerRules, legacy.triggerRules);
  assert.equal(saved.triggerRules.find(r => r.trigger === "idle_30_seconds")?.message, "Ajudo na escolha?");
  assert.deepEqual((await repo.get("store-a"))?.interventionPolicy, legacy.interventionPolicy);
});

test("opt-in changes only the selected channel and preserves merchant timing, triggers and tenant boundaries", async t => {
  const { repo, legacy, update } = await setup(t);
  const other = await repo.save(CheckoutSettingsEntity.createDefault({ merchantId: "store-b" }).snapshot());
  const first = await update.execute("store-a", { idlePolicy: fixed }, legacy.updatedAt);
  assert.deepEqual(first.interventionPolicy.idlePolicies, { storefront: { mode: "fixed", text: "Tudo certo?", revision: 1 } });
  const next = await update.execute("store-a", { idlePolicy: ai }, first.updatedAt);
  assert.deepEqual(next.interventionPolicy, { ...legacy.interventionPolicy, idlePolicies: {
    storefront: { mode: "fixed", text: "Tudo certo?", revision: 1 },
    whatsapp: { mode: "ai", tone: "premium", revision: 1 },
  } });
  assert.deepEqual(next.triggerRules, legacy.triggerRules);
  assert.deepEqual(await repo.get("store-b"), other);
  assert.deepEqual(await repo.get("store-a"), next);
});

test("stale channel revisions and invalid input preserve the whole persisted document", async t => {
  const { repo, legacy, update } = await setup(t);
  const first = await update.execute("store-a", { idlePolicy: fixed }, legacy.updatedAt);
  await assert.rejects(update.execute("store-a", { idlePolicy: fixed, interventionPolicy: { idleSeconds: 180 } },
    first.updatedAt), OptimisticConcurrencyError);
  await assert.rejects(update.execute("store-a", { idlePolicy: { ...fixed, expectedRevision: 1, text: " " } },
    first.updatedAt), /idle_text_invalid/);
  assert.deepEqual(await repo.get("store-a"), first);
  const next = await update.execute("store-a", { idlePolicy: { ...fixed, expectedRevision: 1, text: "  Olá  " } }, first.updatedAt);
  assert.deepEqual(next.interventionPolicy.idlePolicies?.storefront, { mode: "fixed", text: "Olá", revision: 2 });
});

test("only one editor can commit against a merchant timestamp, even within the same millisecond", async t => {
  const { repo, legacy, update } = await setup(t);
  const version = await repo.save(legacy, legacy.updatedAt);
  assert.ok(version.updatedAt > legacy.updatedAt);
  const [a, b] = await Promise.allSettled([fixed, ai].map(idlePolicy =>
    update.execute("store-a", { idlePolicy }, version.updatedAt)));
  const winner = a.status === "fulfilled" ? a : b;
  const loser = a.status === "rejected" ? a : b;
  assert.equal(winner.status, "fulfilled");
  assert.equal(loser.status, "rejected");
  assert.ok(loser.reason instanceof OptimisticConcurrencyError);
  assert.equal(Object.keys(winner.value.interventionPolicy.idlePolicies!).length, 1);
  assert.deepEqual(await repo.get("store-a"), winner.value);
});

test("a delayed first load cannot overwrite a concurrent opt-in with defaults", async t => {
  const { repo, legacy, update } = await setup(t);
  const optedIn = await update.execute("store-a", { idlePolicy: ai }, legacy.updatedAt);
  const delayed = await repo.save(CheckoutSettingsEntity.createDefault({ merchantId: "store-a" }).snapshot(), null);
  assert.deepEqual(delayed, optedIn);
  assert.deepEqual(await repo.get("store-a"), optedIn);
});
