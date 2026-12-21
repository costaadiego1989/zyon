import test from "node:test";
import assert from "node:assert/strict";
import { conversionSession } from "./conversion-session.js";
import { EmbedTokenService } from "../../embed/domain/embed-token.service.js";
import { conversionButtons } from "../../whatsapp-channel/application/services/whatsapp-conversion-buttons.js";
import { HandleStatusUpdateUseCase } from "../../whatsapp-channel/application/use-cases/handle-status-update.use-case.js";
import { buildMetaUiView, presentMetaUi } from "../../whatsapp-channel/domain/ui/meta-ui-renderer.js";
test("T35-only delivery of the actual offer message counts even with repeated, early or reordered receipts", async (t) => {
  const { db, scope } = await conversionSession(t);
  const id = crypto.randomUUID();
  const offerId = "c".repeat(64);
  const conversion = conversionButtons(new EmbedTokenService({ value: Buffer.alloc(32, 5) }), scope, {
    strategy: "balanced",
    action: { kind: "coupon", code: "PRIVATE", benefit: "10%", revision: "0", offerId },
  });
  const view = buildMetaUiView({
    state: { stage: "checkout" },
    blocks: [{ type: "checkout_summary", data: { items: [], totals: { total: 10 }, conversion } }],
    quickReplies: [],
    agentMessage: "Seu pedido",
  } as never);
  const presentation = presentMetaUi(view, "turn");
  const index = presentation.messages.findIndex((m) => JSON.stringify(m).includes("PRIVATE"));
  assert.ok(index >= 0);
  const responseState = {
    phase: "dispatching",
    dispatchingIndex: index,
    state: { view },
    presentation,
    sent: [],
  };
  await db.whatsAppWebhookInbox.create({
    data: {
      id,
      dedupKey: id,
      eventId: id,
      merchantId: scope.merchantId,
      deviceId: "device",
      configId: "config",
      kind: "message",
      streamKey: id,
      payload: {},
      payloadHash: id,
      responseState: JSON.parse(JSON.stringify(responseState)),
    },
  });
  t.after(async () => {
    await db.whatsAppWebhookInbox.delete({ where: { id } });
    await db.$disconnect();
  });
  const receipts = new HandleStatusUpdateUseCase(db);
  const receive = (status: string, messageId = "wamid.id", configId = "config") =>
    receipts.receiveMetaReceipt({
      merchantId: scope.merchantId,
      configId,
      status,
      messageId,
      correlationId: "zyon:" + id + ":" + index,
    });
  await receive("sent");
  await receive("delivered", "wrong");
  await receive("delivered", "wamid.id", "other");
  assert.equal(await db.checkoutEvent.count({ where: scope }), 0);
  await receive("read");
  await receive("delivered");
  await receive("read");
  const rows = await db.checkoutEvent.findMany({ where: scope });
  assert.deepEqual(
    rows.map((r) => [r.eventName, r.metadata]),
    [
      [
        "conversion_exposed",
        { channel: "whatsapp", strategy: "balanced", feature: "coupon", stage: "cart", offerId },
      ],
    ]
  );
});
