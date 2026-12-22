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

const ai = { mode: "ai", tone: "direct", revision: 1 } as const;
const fixed = { mode: "fixed", text: "Quer orientação?", revision: 2 } as const;

test("Zyon_TIM_07", async t => {
  const f = await idleFixture(t);
  const { merchantId, db, id, inbox, old } = f;
  await f.policy(ai);
  const blocked = async () => {
    await f.job().scan();
    assert.deepEqual(f.generated, []);
    assert.deepEqual(await f.rows(), []);
    assert.deepEqual(f.requests, []);
  };
  await db.whatsAppSession.update({ where: { id }, data: { status: "handoff", lastActivityAt: old } });
  await blocked();
  await db.whatsAppSession.update({ where: { id }, data: { status: "active", lastActivityAt: old } });
  await db.checkoutSetting.update({ where: { merchantId }, data: { mode: "manual_only" } });
  await blocked();
  await db.checkoutSetting.update({ where: { merchantId }, data: { mode: "silent_until_trigger", triggerRules: [] } });
  await blocked();
  await db.checkoutSetting.update({ where: { merchantId }, data: { triggerRules: [{ trigger: "idle_30_seconds", enabled: true }] } });
  await db.whatsAppWebhookInbox.update({ where: { id: inbox.id }, data: {
    payload: { ...inbox.payload as object, timestamp: Date.now() - 86_400_000 } } });
  await blocked();
  await db.whatsAppWebhookInbox.update({ where: { id: inbox.id }, data: { payload: inbox.payload as object } });
  await db.completedOrder.create({ data: { ...f.scope, externalOrderId: id, orderTotal: 2, currency: "BRL", completedAt: new Date() } });
  await blocked();
});

test("Zyon_TIM_08", async t => {
  const f = await idleFixture(t);
  await f.policy(ai);
  f.options.generate = async () => {
    await f.activity(new Date(Date.now()));
    return "Sugestão antiga";
  };
  await f.job().scan();
  assert.equal(f.generated.length, 1);
  assert.deepEqual(f.requests, []);
  assert.deepEqual(await f.rows(), []);
  f.advance(180_000);
  await f.policy(fixed);
  await f.job().scan();
  assert.equal(f.generated.length, 1);
  assert.deepEqual(f.requests.map(req => req.text.body), [fixed.text]);
});

test("Zyon_TIM_09", async t => {
  const f = await idleFixture(t);
  await f.policy(ai);
  await f.db.checkoutSession.update({ where: { merchantId_sessionId: f.scope }, data: {
    cart: { items: [{ sku: "cart", quantity: 1 }] }, updatedAt: f.old } });
  f.options.generate = async () => {
    // NOWAIT would fail if composition still held the session transaction.
    await f.db.$queryRaw`SELECT id FROM whatsapp_sessions WHERE id = ${f.id} FOR UPDATE NOWAIT`;
    await f.job().scan();
    f.advance(15_000);
    return "Posso conferir o carrinho?";
  };
  await Promise.all([f.job().scan(), f.job().scan()]);
  await f.job().scan();
  assert.equal(f.generated.length, 1);
  assert.equal(f.generated[0]?.stage, "cart");
  assert.equal(f.generated[0]?.agentTone, "direct");
  assert.equal(f.generated[0]?.idleChannel, "whatsapp");
  assert.deepEqual(f.requests.map(req => req.text.body), ["Posso conferir o carrinho?"]);
  const [row] = await f.rows();
  assert.equal(row?.state, "sent");
  assert.equal(row?.providerMessageId, "wamid.1");
  assert.equal(row?.createdAt.getTime(), Date.now());
  assert.deepEqual((await f.db.whatsAppSession.findUniqueOrThrow({ where: { id: f.id } })).lastActivityAt, f.old);
  assert.deepEqual((await f.db.checkoutSession.findUniqueOrThrow({ where: { merchantId_sessionId: f.scope } })).updatedAt, f.old);
});

test("Zyon_TIM_10", async t => {
  const f = await idleFixture(t);
  await f.policy(fixed, { idleSeconds: 10, cooldownSeconds: 30, maxInterventionsPerSession: 2 });
  await f.activity(new Date(Date.now()));
  f.advance(10_000);
  await f.job().scan();
  assert.deepEqual(f.requests.map(req => req.text.body), [fixed.text]);
  await f.activity(new Date(Date.now()));
  f.advance(29_999);
  await f.job().scan();
  assert.equal(f.requests.length, 1);
  f.advance(1);
  await f.job().scan();
  assert.deepEqual(f.requests.map(req => req.text.body), [fixed.text, fixed.text]);
  await f.activity(new Date(Date.now()));
  f.advance(30_000);
  await f.job().scan();
  assert.equal(f.requests.length, 2);
  assert.equal(f.generated.length, 0);
});

test("revisão alterada durante falha descarta a reserva e permite uma composição atual", async t => {
  const f = await idleFixture(t);
  await f.policy(ai);
  f.options.generate = async () => { await f.policy(fixed); throw new Error("interrompido"); };
  await f.job().scan();
  assert.equal(f.generated.length, 1);
  assert.deepEqual(await f.rows(), []);
  assert.deepEqual(f.requests, []);
  await f.job().scan();
  assert.deepEqual(f.requests.map(req => req.text.body), [fixed.text]);
});

test("a falha do modelo aplica só a reserva da navegação e a incerteza impede repetição", async t => {
  const f = await idleFixture(t);
  await f.policy(ai);
  f.options.generate = async () => { throw new Error("interrompido"); };
  const bodies: string[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)).text.body);
    throw new Error("após submissão");
  });
  await f.job().scan();
  f.advance(31_000);
  await f.job().scan();
  assert.deepEqual(bodies, ["Posso ajudar você a escolher?"]);
  assert.equal(f.generated.length, 1);
  assert.equal((await f.rows())[0]?.state, "submission_unknown");
});

test("uma geração pendente não impede um aviso simultâneo em outra loja", { timeout: 8_000 }, async t => {
  const first = await idleFixture(t);
  await first.policy(ai);
  first.advance(1_000);
  const second = await idleFixture(t);
  await second.policy(fixed);
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  first.options.generate = async () => { await held; return "Ajuda da primeira loja"; };
  const run = first.job().scan();
  try {
    const deadline = performance.now() + 3_000;
    while (performance.now() < deadline && (!second.requests.length || !first.generated.length)) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    assert.equal(first.generated.length, 1);
    assert.equal((await first.rows())[0]?.state, "idle_reserved");
    assert.deepEqual(second.requests.map(req => req.text.body), [fixed.text]);
  } finally {
    release();
    await run;
  }
  assert.deepEqual(second.requests.map(req => req.text.body), [fixed.text, "Ajuda da primeira loja"]);
});

test("Zyon_IDL_09", async t => {
  const f = await idleFixture(t);
  await f.policy({ mode: "ai", tone: "friendly", revision: 1 });
  await f.db.checkoutSession.update({ where: { merchantId_sessionId: f.scope }, data: {
    cart: { items: [{ sku: "empty", quantity: 0 }] }, updatedAt: f.old } });
  f.options.generate = async () => { throw new Error("generation_unavailable"); };
  await f.job().scan();
  assert.deepEqual(f.generated.map(call => call.stage), ["browsing"]);
  assert.deepEqual(f.requests.map(req => req.text.body), ["Posso ajudar você a escolher?"]);
});
