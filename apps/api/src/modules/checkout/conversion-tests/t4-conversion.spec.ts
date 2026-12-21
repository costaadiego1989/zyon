import test from 'node:test';
import assert from 'node:assert/strict';
import { CheckoutSettingsEntity, getConversionPolicy } from "../../checkout-settings/domain/entities/checkout-settings.entity.js";
import { PrismaCheckoutSettingsRepository } from "../../checkout-settings/infrastructure/prisma-checkout-settings.repository.js";
import { createPrismaClient } from "../../../shared/persistence/prisma-client.js";
import { OptimisticConcurrencyError } from "../../../shared/http/http-contract.errors.js";

test("T4-C2-one concurrent edit wins without replacing WhatsApp", async () => {
  const url = new URL(process.env.TEST_DATABASE_URL!);
  assert.equal(url.hostname, "127.0.0.1");
  const db = createPrismaClient(url.href);
  const repo = new PrismaCheckoutSettingsRepository(db);
  const merchantId = crypto.randomUUID();
  try {
    const entity = CheckoutSettingsEntity.createDefault({merchantId});
    const policy = getConversionPolicy({}, "whatsapp");
    policy.features.reviews = true;
    const original = await repo.save(entity.update({conversion:{whatsapp:policy}}).snapshot());
    const edit = CheckoutSettingsEntity.rehydrate(original).update({
      conversion:{storefront:{...policy, strategy:"ticket"}}
    }, new Date(original.updatedAt)).snapshot();
    const outcomes = await Promise.allSettled([repo.save(edit, original.updatedAt), repo.save(edit, original.updatedAt)]);
    assert.equal(outcomes.filter(x => x.status === "fulfilled").length, 1);
    assert.ok(outcomes.some(x => x.status === "rejected" && x.reason instanceof OptimisticConcurrencyError));
    const saved = await repo.get(merchantId);
    assert.deepEqual(saved?.conversion, {whatsapp:policy, storefront:{...policy,strategy:"ticket"}});
  } finally {
    await repo.delete(merchantId);
    await db.$disconnect();
  }
});
