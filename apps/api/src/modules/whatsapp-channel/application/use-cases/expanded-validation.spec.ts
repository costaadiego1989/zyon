import assert from "node:assert/strict";
import { test } from "node:test";
import { HandleIncomingMessageUseCase } from "./handle-incoming-message.use-case.js";

function fixture(fail = false) {
  const saved: any[] = [], sent: any[] = [], cleared: string[] = [];
  const error = Error("controlled_persistence_failure");
  const service = new HandleIncomingMessageUseCase({} as never, { execute: async (response: any) => { sent.push(response); } } as never,
    { clearPostSaleContext: async (id: string) => { cleared.push(id); } } as never, {} as never,
    { handleNpsReply: async (input: any) => { if (fail) throw error; saved.push(input); } } as never);
  const context = { stage: "awaiting_nps", buyerId: "buyer", orderId: "order" };
  const session = { id: "wa-session", postSaleContext: context };
  const input = { merchantId: "merchant", deviceId: "device", fromNumber: "5511999999999", provider: "META_CLOUD" };
  return { saved, sent, cleared, error, context, session,
    reply: (body: string) => (service as any).handlePostSaleReply(session, { ...input, body }) };
}

test("expanded nps ambiguous prose and out-of-menu numbers retain context without saving a guessed rating", async () => {
  for (const reply of ["Não é 5; minha nota é 1", "Minha nota não é 2", "10", "1.5", "5 estrelas, não, 1", ""]) {
    const f = fixture(); assert.equal(await f.reply(reply), true);
    assert.deepEqual(f.saved, []); assert.deepEqual(f.cleared, []); assert.equal(f.session.postSaleContext, f.context);
    assert.equal(f.sent.length, 1); assert.equal(f.sent[0].toNumber, "5511999999999"); assert.equal(f.sent[0].merchantId, "merchant");
    assert.equal(f.sent[0].text, "Ops! 😅 Não entendi. Pode responder com um número de *1 a 5* (estrelas)? É rapidinho! ⭐");
  }
});

test("expanded nps explicit numeric selections preserve scoped score conversion and clear only after persistence", async () => {
  for (const [body, score] of [["1", 2], ["2", 4], ["3", 6], [" 4 ", 8], ["5", 10]] as const) {
    const f = fixture(); assert.equal(await f.reply(body), true);
    assert.deepEqual(f.saved, [{ merchantId: "merchant", buyerId: "buyer", orderId: "order", score, feedback: undefined }]);
    assert.deepEqual(f.cleared, ["wa-session"]); assert.equal(f.sent.length, 1);
    assert.equal(f.sent[0].toNumber, "5511999999999"); assert.equal(f.sent[0].merchantId, "merchant");
  }
});

test("expanded nps failed persistence retains context without a thank-you or retry", async () => {
  const f = fixture(true); await assert.rejects(f.reply("5"), error => error === f.error);
  assert.deepEqual(f.cleared, []); assert.deepEqual(f.sent, []); assert.equal(f.session.postSaleContext, f.context);
});
