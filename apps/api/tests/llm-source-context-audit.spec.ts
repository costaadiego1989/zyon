import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { writeSourceContextAudit } from "./llm-source-context-audit.mjs";
import { reconcileExpandedInventory } from "./reconcile-llm-expanded-inventory.mjs";
import { expandedTestPlan } from "./run-llm-expanded-tests.mjs";
import { InMemoryCheckoutRepository } from "../src/modules/checkout/infrastructure/repositories/in-memory-checkout.repository.js";
import { checkoutSession } from "../src/modules/checkout/__tests__/checkout-test-fixtures.js";
import { createSendChatUseCase } from "../src/modules/checkout/application/use-cases/send-chat-message.fixture.js";
import { CheckoutCustomerService } from "../src/modules/checkout/application/services/checkout-customer.service.js";
import { CheckoutShippingService } from "../src/modules/checkout/application/services/checkout-shipping.service.js";
import { CheckoutOfferService } from "../src/modules/checkout/application/services/checkout-offer.service.js";
import { DeterministicConversationAdapter } from "../src/modules/checkout/infrastructure/adapters/deterministic-conversation.adapter.js";
import { localCheckoutScope } from "../src/modules/checkout/__tests__/local-checkout-scope.fixture.js";

test("source context audit: preserves historical artifacts and distinguishes inventory from semantic evidence", () => {
  const sourceArchive = new URL("../../../.specs/features/llm-source-context-continuation/", import.meta.url);
  const archiveNames = ["audit.json", "inventory-current.json"];
  const archiveBytes = archiveNames.map(name => fs.existsSync(new URL(name, sourceArchive)) ? fs.readFileSync(new URL(name, sourceArchive)) : undefined);
  const history = new URL("../../../.specs/features/llm-expanded-improvements/inventory-reconciliation.json", import.meta.url);
  const before = fs.existsSync(history) ? fs.readFileSync(history, "utf8") : undefined;
  const prior = reconcileExpandedInventory({ persist: false });
  assert.equal(fs.existsSync(history) ? fs.readFileSync(history, "utf8") : undefined, before);
  assert.equal(prior.semanticAccuracy, "not_evaluated");
  const report = writeSourceContextAudit();
  for (const [index, name] of archiveNames.entries())
    assert.deepEqual(fs.existsSync(new URL(name, sourceArchive)) ? fs.readFileSync(new URL(name, sourceArchive)) : undefined, archiveBytes[index]);
  if (before !== undefined) assert.equal(JSON.parse(before).revision, report.baseline, "archived predecessor keeps its own revision");
  assert.equal(report.evidence, "bounded_source_and_native_tests");
  assert.equal(report.semanticAccuracy, "not_evaluated");
  assert.equal(report.currentContextUnreviewedOccurrences, null);
  assert.equal(report.inventory.occurrencesAreDefects, false);
  assert.equal(report.inventory.scope.resolvesAliasedRegex, false);
  assert.equal(report.gateway.staticMethodReferences.length, 0);
  assert.equal(report.gateway.productionUsage, "not_established");
  assert.equal(report.correctedConsumers.length, 3);
  assert.equal(report.inventory.sourceDigest.length, 64);
});

test("source context audit: registered guard selects every corrected native consumer without live files", () => {
  const files = expandedTestPlan().flatMap((group: any) => group.files);
  for (const suffix of ["checkout-payment-context.spec.ts", "checkout-chat-baseline.spec.ts", "quoted-target-public-facts.spec.ts",
    "quoted-target-context.spec.ts", "whatsapp-post-cart-offer.service.spec.ts", "message-context.spec.ts", "llm-source-context-audit.spec.ts"]) {
    assert.ok(files.some((file: string) => file.endsWith(suffix)), suffix);
  }
  assert.equal(new Set(files).size, files.length);
  assert.equal(files.some((file: string) => file.endsWith(".live.spec.ts")), false);
});

test("source context audit: actual checkout consumer replaces generic shipping wording with current native field guidance", async () => {
  const sessions = new InMemoryCheckoutRepository();
  sessions.saveSession(checkoutSession({ cohort: "holdout", shipping: undefined, customer: {
    fullName: "Fixture Buyer", email: "buyer@example.test", phone: "11987654321", email_verified: true,
  } }));
  const customer = new CheckoutCustomerService(sessions);
  const useCase = createSendChatUseCase(sessions, { customerService: customer,
    shippingService: new CheckoutShippingService(sessions, customer, undefined, undefined, undefined, localCheckoutScope(sessions)),
    offerService: new CheckoutOfferService(sessions), conversation: new DeterministicConversationAdapter(),
  });
  const response = await useCase.execute({ merchant_id: "mrc_1", session_id: "chk_1", conversation_id: "conv_1", user_message: "Entregam em todo o Brasil?" });
  assert.equal(response.message, "📍 *Endereço de entrega*\n\nQual é o CEP da entrega? Com ele, consulto o endereço e as opções de frete.");
  assert.equal(response.stage, "shipping");
  assert.deepEqual(response.missing_fields, ["CEP"]);
  assert.equal(sessions.getSession("mrc_1", "chk_1")!.paymentMethod, undefined);
});
