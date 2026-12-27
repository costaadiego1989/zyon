import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { marketingTestFixture } from "../marketing-test-fixture.js";
import type { MarketingConversation } from "../domain/marketing.js";
import { MarketingConversationsService } from "./marketing-conversations.service.js";
import { handoffCart } from "../domain/handoff-cart.js";

test("handoff requires the current owner and a live, matching tenant, phone, device and cart", async () => {
  const f = marketingTestFixture();
  const other = "qa-other-" + randomUUID();
  const phone = "5511900000000";
  const contact = f.contact({ phone });
  const now = new Date();
  const merchantId = f.merchantId;
  const c: MarketingConversation = {
    id: randomUUID(), contactId: contact.id, merchantId, channel: "whatsapp", mode: "human",
    externalId: randomUUID(), deviceId: "META_CLOUD:" + randomUUID(), version: 1,
    lastInboundAt: now.toISOString(), updatedAt: now.toISOString(), openingChoice: "declined",
    assignedUserId: "owner", pendingQuestion: null,
  };
  const item = { variantId: "v", sku: "Azul", name: "Camisa", quantity: 2, unitPriceCents: 1250, internalNote: "hidden" };
  const data = { sessionId: c.externalId, items: [item], total: 2500, discount: 100,
    updatedAt: now, expiresAt: new Date(now.getTime() + 60000) };
  const session = { merchantId, deviceId: c.deviceId!, buyerPhone: phone, status: "active", conversationState: { version: 1, conversationId: c.externalId } };
  const service = new MarketingConversationsService(f.repository, { requirePlan: async () => {} } as never,
    {} as never, { now: () => new Date(now.getTime() + 1000) });
  const read = async (owner = "owner") => (await service.detail(merchantId, c.id, undefined, owner)).cart;
  const scope = { merchantId, sessionId: c.externalId };
  const save = async () => f.repository.transaction(merchantId,"prepare", async tx => {
    await tx.saveContact(contact);
    await tx.saveConversation(c);
  });
  try {
    await save();
    await f.db.storefrontCart.create({ data: { ...data, merchantId: other } });
    await f.db.whatsAppSession.create({ data: session });
    assert.equal(await read(), null);
    await f.db.storefrontCart.create({ data: { ...data, merchantId } });
    assert.equal(await read("another-agent"), null);
    const result = await read();
    assert.equal(result?.totalCents, 2400);
    assert.deepEqual(result?.items, [{ variant:"Azul", name:"Camisa", quantity:2 }]);
    assert.equal(JSON.stringify(result).includes(phone), false);
    await f.db.storefrontCart.updateMany({ where:scope, data:{total:1250,discount:0,items:[{...item,quantity:1}], updatedAt:now} });
    assert.equal((await read())?.totalCents,1250);
    await f.db.whatsAppSession.updateMany({where:{merchantId,deviceId:session.deviceId},data:{status:"expired"}});
    assert.equal(await read(),null);
    await f.db.whatsAppSession.updateMany({where:{merchantId,deviceId:session.deviceId},data:{status:"active",buyerPhone:"5511900000001"}});
    assert.equal(await read(),null);
    await f.db.whatsAppSession.updateMany({where:{merchantId,deviceId:session.deviceId},data:{buyerPhone:phone,deviceId:"META_CLOUD:other"}});
    assert.equal(await read(),null);
    await f.db.whatsAppSession.updateMany({where:{merchantId},data:{deviceId:session.deviceId}});
    assert.ok(await read());
    await f.db.storefrontCart.updateMany({where:scope,data:{expiresAt:now}});
    assert.equal(await read(),null);
    assert.equal(handoffCart({...data,total:2400},now),null);
    assert.equal(handoffCart({...data,items:[{...item,quantity:-1}]},now),null);
    await assert.rejects(service.detail(other,c.id,undefined,"owner"), /marketing_conversation_not_found/);
  } finally {
    await f.db.whatsAppSession.deleteMany({where:{merchantId}});
    for(const id of [merchantId,other]) await f.db.storefrontCart.deleteMany({where:{merchantId:id,sessionId:c.externalId}});
    await f.cleanup();
  }
});
