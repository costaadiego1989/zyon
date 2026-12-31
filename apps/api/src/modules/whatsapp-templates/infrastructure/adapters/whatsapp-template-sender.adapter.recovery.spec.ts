import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { dispatchFixture } from "../../../cart-recovery/__tests__/recovery-dispatch.js";
import { RecoveryMessageJournal } from "../../../cart-recovery/infrastructure/recovery-message-journal.js";
import { SendWhatsAppMessageUseCase } from "../../application/use-cases/send-whatsapp-message.use-case.js";
import type { TemplateSendInput } from "../../domain/ports/whatsapp-template-sender.port.js";
import { WhatsAppTemplateSenderAdapter } from "./whatsapp-template-sender.adapter.js";

async function setup(t: TestContext) {
  const fixture = await dispatchFixture(t);
  const { save, configs, templates, meta, resolver, prisma } = fixture;
  await save(2, 1);
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const posts: unknown[] = [];
  globalThis.fetch = async (_, init) => {
    posts.push(JSON.parse(String(init!.body)));
    return Response.json({ messages: [{ id: "wamid.test" }] });
  };
  const adapter = new WhatsAppTemplateSenderAdapter(configs, templates, meta, resolver);
  const send = (change?: (request: TemplateSendInput) => void, authorize = async () => {}) =>
    new SendWhatsAppMessageUseCase(templates, { async sendTemplate(request) {
      change?.(request);
      return adapter.sendTemplate(request);
    } }, undefined, undefined, configs, prisma, resolver).execute({
      merchantId: "store-a", correlationId: "reminder", type: "cart_recovery", recoveryStep: 2,
      toPhone: "+5511999991111", assertDispatchAuthorized: authorize,
      variables: { buyerName: "Ana", link: "https://shop.invalid/cart", coupon: "forbidden", discount: 99 },
    });
  return { ...fixture, send, posts };
}

test("Zyon_TPL_07", async t => {
  const { send, posts, account, statuses, prisma } = await setup(t);
  for (const state of ["submitted", "paused", "rejected"] as const) {
    statuses.set("step_2_v1", "approved");
    const result = await send(() => { statuses.set("step_2_v1", state); });
    assert.equal(result.status, "skipped");
  }
  statuses.clear();
  const switched = await send(undefined, async () => { account.wabaId = "444444444"; });
  assert.equal(switched.status, "skipped");
  assert.equal(posts.length, 0);
  assert.equal(await prisma.recoveryMessage.count({ where: { status: "accepted" } }), 0);
});

test("Zyon_TPL_08", async t => {
  const { send, posts, checks, prisma } = await setup(t);
  const accepted = await send();
  assert.equal(accepted.status, "sent");
  assert.equal(accepted.templateRevision, 1);
  assert.deepEqual(posts, [{ messaging_product: "whatsapp", to: "5511999991111", type: "template",
    biz_opaque_callback_data: "reminder", template: { name: "step_2_v1", language: { code: "pt_BR" },
      components: [{ type: "body", parameters: [{ type: "text", text: "Ana" }, { type: "text", text: "https://shop.invalid/cart" }] }] } }]);
  assert.equal(checks.length, 2);
  assert.deepEqual(checks[1], ["store-a", "step_2_v1", { fresh: true, recoveryLinkSlot: "2", wabaId: "123456789", language: "pt_BR",
    category: "MARKETING", body: "Etapa 2 v1 para {{1}} em {{2}}" }]);
  const [message] = await new RecoveryMessageJournal(prisma).list("store-a", ["reminder"]);
  assert.equal(message.template, "step_2_v1");
  assert.equal(message.body, "Etapa 2 v1 para Ana em https://shop.invalid/cart");
  assert.equal(message.provider_message_id, "wamid.test");
});

test("a new approval before transport resolves again for the same contact", async t => {
  const { send, save, posts, prisma } = await setup(t);
  let edited = false;
  const result = await send(undefined, async () => {
    if (!edited) { edited = true; await save(2, 2); }
  });
  assert.equal(result.status, "sent");
  assert.equal(result.templateRevision, 2);
  assert.equal(posts.length, 1);
  assert.equal((posts[0] as { template: { name: string } }).template.name, "step_2_v2");
  const accepted = await prisma.recoveryMessage.findMany({ where: { status: "accepted" } });
  assert.deepEqual(accepted.map(m => m.correlationId), ["reminder"]);
});

test("provider id, language, rendered parameters and digest cannot be switched after selection", async t => {
  const { send, posts } = await setup(t);
  const changes: ((request: TemplateSendInput) => void)[] = [
    r => { r.contentSid = "other"; }, r => { r.language = "en_US"; },
    r => { r.contentVariables["1"] = "other"; }, r => { r.contentVariables["3"] = "discount"; },
    r => { r.expectedTemplate!.bodyDigest = "different"; },
  ];
  for (const change of changes) assert.equal((await send(change)).status, "skipped");
  assert.deepEqual(posts, []);
});
