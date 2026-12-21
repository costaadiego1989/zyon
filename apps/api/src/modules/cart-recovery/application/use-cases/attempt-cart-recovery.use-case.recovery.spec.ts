import test from "node:test";
import assert from "node:assert/strict";
import { Logger } from "@nestjs/common";
import { recoveryFlow } from "../../__tests__/recovery-flow.js";

test("Zyon_MSG_07", async t => {
  const f = await recoveryFlow(t);
  const logs: unknown[] = [];
  for (const key of ["debug", "log", "warn", "error"] as const) {
    t.mock.method(Logger.prototype, key, (...args: unknown[]) => { logs.push(args); });
  }
  f.state.allowed.clear();
  assert.deepEqual(await f.first().execute(f.input), { created: false });
  assert.equal(await f.prisma.recoveryAttempt.count(), 0);
  const log = JSON.stringify(logs);
  assert.match(log, /"step":0/);
  assert.match(log, /no_authorized_channel/);
  assert.doesNotMatch(log, /ana@example|55119999|Ana|carrinho|https:/i);
  assert.equal(f.posts.length + f.emails.length, 0);
});

test("a single durable claim links the accepted first version and the correct signed cart", async t => {
  const f = await recoveryFlow(t);
  await f.save(0, 1);
  const results = await Promise.all([f.first().execute(f.input), f.first().execute(f.input)]);
  assert.equal(results.filter(r => r.created).length, 1);
  await f.save(0, 2);
  assert.equal((await f.first().execute(f.input)).created, false);
  assert.equal(await f.prisma.recoveryAttempt.count(), 1);
  const row = await f.prisma.recoveryAttempt.findFirstOrThrow({ include: { templateVersion: true } });
  assert.equal(row.status, "sent");
  assert.equal(row.channel, "whatsapp_template");
  assert.equal(row.templateMerchantId, "store-a");
  assert.equal(row.templateStep, 0);
  assert.equal(row.templateChannel, "whatsapp");
  assert.equal(row.templateRevision, 1);
  assert.equal(row.templateVersion?.contentSid, "step_0_v1");
  assert.equal(row.sentAt?.getTime(), f.start);
  assert.equal(await f.prisma.recoveryFollowUp.count(), 2);
  assert.equal(f.posts.length, 1);
  assert.equal(f.emails.length, 0);
  assert.equal(new Set(f.state.reserved).size, 1);
  const url = new URL(f.posts[0].template.components[0].parameters[1].text);
  assert.equal(url.pathname, "/store/casa");
  const claim = f.tokens.verify(url.searchParams.get("recovery"));
  assert.equal(claim.merchantId, "store-a");
  assert.equal(claim.sessionId, "cart-a");
  assert.equal(claim.issuedAt, f.start / 1000);
});

test("only the accepted email revision is attributed when the WhatsApp candidate is unavailable", async t => {
  const f = await recoveryFlow(t);
  await f.save(0, 1, "whatsapp", false);
  await f.save(0, 1, "email");
  await f.save(0, 2, "email");
  await f.first().execute(f.input);
  const row = await f.prisma.recoveryAttempt.findFirstOrThrow();
  assert.deepEqual([row.status, row.templateMerchantId, row.templateChannel, row.templateStep, row.templateRevision],
    ["sent", "store-a", "email", 0, 2]);
  assert.equal(f.posts.length, 0);
  assert.equal(f.emails.length, 1);
  assert.match(f.emails[0], /Etapa 0 v2/);
});

test("unknown acceptance holds the exact version and never schedules another contact", async t => {
  const f = await recoveryFlow(t);
  await f.save(0, 1);
  f.state.timeout = true;
  await f.first().execute(f.input);
  assert.equal((await f.first().execute(f.input)).created, false);
  const row = await f.prisma.recoveryAttempt.findFirstOrThrow();
  assert.deepEqual([row.status, row.channel, row.templateStep, row.templateRevision], ["unknown", "whatsapp_template", 0, 1]);
  assert.equal(f.posts.length, 1);
  assert.equal(f.emails.length, 0);
  assert.equal(await f.prisma.recoveryFollowUp.count(), 0);
});

test("revocation during verification suppresses physical transport", async t => {
  const f = await recoveryFlow(t);
  await f.save(0, 1);
  await f.first().execute({ ...f.input, assertDispatchAuthorized: async () => { f.state.allowed.clear(); } });
  const row = await f.prisma.recoveryAttempt.findFirstOrThrow();
  assert.equal((row.deliveryMetadata as { reason: string }).reason, "notification_authority_changed");
  assert.equal(row.templateRevision, null);
  assert.equal(f.posts.length + f.emails.length, 0);
});
