import assert from "node:assert/strict";
import test from "node:test";
import { idleFixture } from "./__tests__/idle-recovery.fixture.js";

test("Zyon_TIM_06", async t => {
  const { advance, requests, job, rows } = await idleFixture(t);
  const worker = job();
  let tick!: () => void;
  let interval = 0;
  const timer = t.mock.method(globalThis, "setInterval", (callback: () => void, delay: number) => {
    tick = callback;
    interval = delay;
    return { unref() {} };
  });
  worker.onModuleInit();
  timer.mock.restore();
  assert.equal(interval, 15_000);
  advance(-1);
  await worker.scan();
  assert.deepEqual(await rows(), []);
  advance(90_001);
  tick();
  await worker["running"];
  assert.equal(requests.length, 1);
  assert.equal((await rows())[0]?.state, "sent");
  await worker.onModuleDestroy();
});

test("a tolerância termina no primeiro milissegundo após 90 segundos", async t => {
  const { advance, job, rows, requests } = await idleFixture(t);
  advance(90_001);
  await job().scan();
  assert.deepEqual(await rows(), []);
  assert.deepEqual(requests, []);
});

test("modo manual e janela de 24 horas vencida impedem a própria reserva", async t => {
  const { db, merchantId, inbox, job, rows } = await idleFixture(t);
  await db.checkoutSetting.update({ where: { merchantId }, data: { mode: "manual_only" } });
  await job().scan();
  assert.deepEqual(await rows(), []);
  await db.checkoutSetting.update({ where: { merchantId }, data: { mode: "silent_until_trigger" } });
  await db.whatsAppWebhookInbox.update({ where: { id: inbox.id }, data: {
    payload: { ...inbox.payload as object, timestamp: Date.now() - 86_400_000 } } });
  await job().scan();
  assert.deepEqual(await rows(), []);
});

test("dois processos recuperam uma única reserva abandonada antes da submissão", async t => {
  const { db, advance, job, rows, requests, old, id } = await idleFixture(t);
  const before = await db.whatsAppSession.findUniqueOrThrow({ where: { id } });
  await Promise.all([job().scan(), job().scan()]);
  const [sent] = await rows();
  assert.equal(requests.length, 1);
  assert.equal(sent?.state, "sent");
  // Simulate process death before dispatch, then restart after the lease.
  await db.whatsAppDelivery.update({ where: { id: sent!.id }, data: {
    state: "idle_reserved", providerMessageId: null, updatedAt: new Date(Date.now()) } });
  await job().scan();
  assert.equal(requests.length, 1);
  advance(31_000);
  await Promise.all([job().scan(), job().scan()]);
  assert.equal(requests.length, 2);
  const [recovered] = await rows();
  assert.equal(recovered?.state, "sent");
  assert.notEqual(recovered?.processingToken, sent!.processingToken);
  assert.equal(before.lastActivityAt.getTime(), old.getTime());
  assert.deepEqual(await db.whatsAppSession.findUniqueOrThrow({ where: { id } }), before);
});
