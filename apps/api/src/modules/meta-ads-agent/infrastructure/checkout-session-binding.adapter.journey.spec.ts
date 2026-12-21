import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { GenerateRecoveryLinkUseCase } from "../../cart-recovery/application/use-cases/generate-recovery-link.use-case.js";
import { ResumeRecoveryCheckoutUseCase } from "../../cart-recovery/application/use-cases/resume-recovery-checkout.use-case.js";
import { RecoveryLinkTokenService } from "../../cart-recovery/domain/recovery-link-token.service.js";
import { checkoutSession, testCart } from "../../checkout/__tests__/checkout-test-fixtures.js";
import { journeyDatabase } from "../../checkout/__tests__/journey-database.js";
import { PrismaCheckoutRepository } from "../../checkout/infrastructure/prisma/prisma-checkout.repository.js";
import { AttributionService } from "../application/attribution.service.js";
import { CheckoutSessionBindingAdapter } from "./checkout-session-binding.adapter.js";
import { PrismaAttributionTouchRepository } from "./prisma-attribution-touch.repository.js";
import { PrismaMetaAdsRepository } from "./prisma-meta-ads.repository.js";

const merchantId = "store-a", sessionId = "checkout-a", sourceId = "conversation-a";
const session = checkoutSession({ merchantId, sessionId, cart: testCart({ source: "storefront", cart_ref: sourceId }) });

async function setup(t: TestContext) {
  const { prisma } = await journeyDatabase(t);
  const sessions = new PrismaCheckoutRepository(prisma);
  await sessions.createSessionIfAbsent(session, { serverChannel: "storefront" });
  const adapter = new CheckoutSessionBindingAdapter(sessions, prisma);
  const replace = (cart: object) => prisma.checkoutSession.update({
    where: { merchantId_sessionId: { merchantId, sessionId } }, data: { cart: JSON.parse(JSON.stringify(cart)) }
  });
  return { prisma, sessions, adapter, replace };
}

test("Zyon_ORD_09", async t => {
  const f = await setup(t);
  const repo = new PrismaMetaAdsRepository(f.prisma);
  const clock = () => new Date("2026-04-30T12:00:00Z");
  await repo.mutate(merchantId, [], state => {
    state.campaigns.A = { id: "A", createdByAgent: true, remoteCampaignId: "300", remoteAdIds: ["500"] } as never;
    return { result: null, records: [{ key: "campaign-origin:A", kind: "audit",
      payload: { source: "agent", campaignId: "A" }, createdAt: clock().toISOString() }] };
  });
  const attribution = new AttributionService(repo, {} as never, {} as never, {} as never,
    Buffer.alloc(32, 7).toString("base64"), clock, undefined, new PrismaAttributionTouchRepository(f.prisma, clock));
  await attribution.captureStore(merchantId, { sessionId: sourceId, token: attribution.trackingToken(merchantId, "A"),
    consent: true, consentVersion: "test" });
  const touches = () => repo.listRecords(merchantId, "attribution_touch");
  const original = await touches();
  assert.equal(original.length, 1);

  const previous = process.env.PUBLIC_STOREFRONT_URL;
  t.after(() => {
    if (previous === undefined) delete process.env.PUBLIC_STOREFRONT_URL;
    else process.env.PUBLIC_STOREFRONT_URL = previous;
  });
  process.env.PUBLIC_STOREFRONT_URL = "http://127.0.0.1:3080";
  const tokens = new RecoveryLinkTokenService("a".repeat(32));
  const local = { merchant: { findUnique: async () => ({ storeSlug: "demo" }) }, completedOrder: { findFirst: async () => null },
    paymentIntent: { findFirst: async () => null } } as never;
  const origin = { resolve: async () => ({ channel: "storefront" }) } as never;
  const generate = new GenerateRecoveryLinkUseCase(local, f.sessions, tokens, origin);
  const resume = new ResumeRecoveryCheckoutUseCase(local, f.sessions, tokens,
    { resolve: async () => ({ globalUserId: session.globalUserId, customer: { email: session.customer!.email!.toLowerCase() } }) } as never,
    { execute: (args: object) => args } as never, origin);
  const url = new URL(await generate.execute({ merchantId, sessionId }));
  assert.equal(url.searchParams.has("zyon_ad"), false);
  await f.replace(testCart({ source: "storefront" }));
  const result = await resume.execute({ slug: "demo", token: url.searchParams.get("recovery"), origin: url.origin });
  const checkout = (result as unknown as { recoveredCheckoutSessionId: string }).recoveredCheckoutSessionId;
  assert.equal(checkout, sessionId);
  const parent = await f.adapter.parent(merchantId, checkout);
  assert.equal(parent, sourceId);
  const bound = await attribution.bindSession(merchantId, parent, checkout);
  assert.deepEqual([bound?.campaignId, bound?.originSessionId, bound?.grantedAt], ["A", sourceId, clock().toISOString()]);
  await attribution.bindSession(merchantId, parent, checkout);
  assert.deepEqual(await touches(), original);
  assert.equal(await f.prisma.salesJourneyEvent.count(), 1);
});

test("conflicting persisted parents are rejected even with the same authenticated buyer", async t => {
  const f = await setup(t);
  assert.equal(await f.adapter.parent(merchantId, sessionId), sourceId);
  await f.replace(testCart({ source: "storefront", cart_ref: "different-session" }));
  assert.equal(await f.adapter.parent(merchantId, sessionId), null);
  assert.equal(await f.adapter.parent("store-b", sessionId), null);
});

test("a contact match, self-reference or invalid cart cannot create a binding", async t => {
  const f = await setup(t);
  for (const cart of [testCart({ source: "checkout" }), testCart({ source: "storefront", cart_ref: sessionId }),
    testCart({ source: "storefront", cart_ref: "not a session" })]) {
    await f.replace(cart);
    assert.equal(await f.adapter.parent(merchantId, sessionId), null);
  }
  assert.equal(await f.prisma.salesJourneyBinding.count(), 0);
});

test("retention of a parent blocks recovery from its legacy cart reference", async t => {
  const f = await setup(t);
  await f.prisma.$queryRaw`SELECT forget_sales_journey_source(${merchantId}, 'cart', ${sourceId}, 0)`;
  assert.equal(await f.adapter.parent(merchantId, sessionId), null);
});
