import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { dispatchFixture } from "../../../cart-recovery/__tests__/recovery-dispatch.js";
import { RecoveryMessageJournal } from "../../../cart-recovery/infrastructure/recovery-message-journal.js";
import { SendWhatsAppMessageUseCase } from "./send-whatsapp-message.use-case.js";
import type { TemplateSendInput, TemplateSendResult } from "../../domain/ports/whatsapp-template-sender.port.js";

async function router(t: TestContext) {
  const { templates, configs, save, resolver, prisma } = await dispatchFixture(t);
  const requests: TemplateSendInput[] = [];
  const emails: { to: string; subject: string; html: string }[] = [];
  const authorized = new Set(["email", "whatsapp"]);
  const input = { type: "cart_recovery" as const, merchantId: "store-a", correlationId: "first", recoveryStep: 1,
    variables: { link: "https://shop.invalid/cart", buyerName: "Ana", storeName: "Casa" },
    toPhone: "+5511999991111", fallbackEmail: "buyer@example.invalid",
    async assertDispatchAuthorized(channel?: string) {
      if (!channel || !authorized.has(channel)) throw new Error("revoked");
    } };
  const sender = (response?: TemplateSendResult) => new SendWhatsAppMessageUseCase(templates, {
    async sendTemplate(request) {
      await request.assertDispatchAuthorized?.();
      requests.push(request);
      if (!response) throw new Error("timeout");
      return response;
    },
  }, undefined, { async send(mail) {
    emails.push(mail);
    return { status: "sent", messageId: "mail" };
  } }, configs, prisma, resolver);
  const messages = () => new RecoveryMessageJournal(prisma).list("store-a", ["first"]);
  await save(1, 1, "email");
  return { input, sender, requests, emails, save, authorized, messages };
}

test("Zyon_TPL_13", async t => {
  const { sender, input, requests, emails, save, authorized, messages } = await router(t);
  await save(1, 1, "whatsapp", false);
  const sent = await sender().execute(input);
  assert.equal(sent.fallbackReason, "approved_template_unavailable");
  assert.equal(sent.channel, "email");
  assert.equal(sent.status, "sent");
  assert.equal(sent.templateRevision, 1);
  assert.deepEqual(emails.map(e => [e.to, e.subject]), [["buyer@example.invalid", "Loja Casa 1"]]);
  assert.match(emails[0].html, /Etapa 1 v1 para Ana/);
  assert.equal((await messages())[0].body, "Etapa 1 v1 para Ana em https://shop.invalid/cart");
  authorized.delete("email");
  const revoked = await sender().execute({ ...input, correlationId: "second" });
  assert.equal(revoked.reason, "notification_authority_changed");
  assert.equal(revoked.status, "skipped");
  assert.equal(emails.length, 1);
  assert.equal(requests.length, 0);
});

test("Zyon_TPL_14", async t => {
  const { sender, input, requests, emails } = await router(t);
  const none = await sender().execute({ ...input, fallbackEmail: undefined });
  assert.equal(none.status, "skipped");
  assert.equal(none.channel, "none");
  assert.equal(none.reason, "no_reachable_channel");
  assert.equal(none.fallbackReason, "approved_template_unavailable");
  assert.equal((await sender().execute({ ...input, assertDispatchAuthorized: undefined })).reason, "notification_authority_changed");
  assert.equal(emails.length + requests.length, 0);
});

test("Zyon_REC_06", async t => {
  const { sender, input, requests, emails, save, messages } = await router(t);
  await save(1, 1);
  const first = await sender().execute(input);
  assert.equal(first.status, "uncertain");
  assert.equal(first.channel, "whatsapp_template");
  assert.equal((await messages())[0].status, "unknown");
  await save(1, 2);
  const retry = await sender().execute({ ...input, toPhone: undefined });
  assert.equal(retry.status, "uncertain");
  assert.equal(retry.reason, "provider_acceptance_unknown");
  assert.equal(requests.length, 1);
  assert.equal(emails.length, 0);
  assert.equal((await messages()).length, 1);
});

test("the automated step never switches channel after a provider POST, even on a 400", async t => {
  const { sender, input, requests, emails, save } = await router(t);
  await save(1, 1);
  const result = await sender({ messageId: "", status: "failed", acceptance: "not_accepted", reason: "meta_http_400" }).execute(input);
  assert.equal(result.status, "failed");
  assert.equal(result.channel, "whatsapp_template");
  assert.equal(requests[0].contentSid, "step_1_v1");
  assert.deepEqual(requests[0].contentVariables, { "1": "Ana", "2": "https://shop.invalid/cart" });
  assert.equal(emails.length, 0);
});
