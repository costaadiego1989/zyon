import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { marketingTestFixture } from "../marketing-test-fixture.js";

test("CON-01 stable bounded preview uses the latest public message in a store thread", async (t) => {
  const f = marketingTestFixture();
  t.after(f.cleanup);
  const { merchantId, now } = f;
  const conversationId = randomUUID();
  await f.repository.transaction(merchantId, "thread", async (tx) => {
    await tx.saveConversation({
      merchantId,
      id: conversationId,
      contactId: null,
      externalId: randomUUID(),
      channel: "site",
      mode: "ai",
      assignedUserId: null,
      version: 1,
      lastInboundAt: now,
      updatedAt: now,
      deviceId: null,
      openingChoice: "pending",
      pendingQuestion: null,
    });
    for (const content of ["old", "a".repeat(140), "internal"]) {
      await tx.appendMessage({
        merchantId,
        conversationId,
        id: randomUUID(),
        dedupKey: randomUUID(),
        role: content === "internal" ? "system" : "buyer",
        content,
        createdAt: now,
        status: "recorded",
        providerMessageId: null,
        authorId: null,
        campaignId: null,
      });
    }
    const result = await tx.conversations(25, 0);
    assert.equal(result.total, 1);
    assert.equal(result.items[0].preview, "a".repeat(120));
  });
});
