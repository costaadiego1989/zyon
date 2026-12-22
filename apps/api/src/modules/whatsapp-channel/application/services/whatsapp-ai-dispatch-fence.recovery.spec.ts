import assert from "node:assert/strict";
import { Logger } from "@nestjs/common";
import test from "node:test";
import { idleFixture } from "./__tests__/idle-recovery.fixture.js";

type Scenario = Awaited<ReturnType<typeof idleFixture>>;
const changes: Array<[string, string, (f: Scenario) => Promise<unknown>]> = [
  ["retomada", "new_input", f => f.activity(new Date())],
  ["pagamento", "paid", f => f.db.completedOrder.create({ data: {
    ...f.scope, externalOrderId: f.id, currency: "BRL", orderTotal: 1, completedAt: new Date() } })],
  ["contato alterado", "invalid_turn", f => f.db.whatsAppSession.update({
    where: { id: f.id }, data: { buyerPhone: "+5511000000001" } })],
  ["atendimento humano", "session_unavailable", f => f.db.whatsAppSession.update({
    where: { id: f.id }, data: { status: "handoff" } })],
  ["gatilho desligado", "trigger_disabled", f => f.db.checkoutSetting.update({
    where: { merchantId: f.merchantId }, data: { triggerRules: [{ trigger: "idle_30_seconds", enabled: false }] } })],
  ["outra revisão", "policy_changed", f => f.db.checkoutSetting.update({
    where: { merchantId: f.merchantId }, data: { interventionPolicy: { idleSeconds: 180,
      idlePolicies: { whatsapp: { mode: "fixed", text: "Texto privado", revision: 1 } } } } })],
  ["conexão alterada", "connection_changed", f => f.db.whatsAppChannelConfig.update({
    where: { id: f.configId }, data: { credentials: { ...f.config.credentials as object, accessToken: "another" } } })],
  ["carrinho alterado sem mudar a etapa", "episode_changed", f => f.db.checkoutSession.update({
    where: { merchantId_sessionId: f.scope }, data: { updatedAt: new Date(f.old.getTime() - 1), version: { increment: 1 } } })],
  ["fim da janela durante o envio", "invalid_turn", async f => { f.advance(86_400_000); }],
];

for (const [label, reason, change] of changes) test("barreira final de inatividade: " + label, async t => {
  const f = await idleFixture(t);
  const logs: unknown[] = [];
  t.mock.method(Logger.prototype, "log", (entry: unknown) => logs.push(entry));
  t.mock.method(f.adapter["configRepo"], "findById", async () => {
    await change(f);
    return f.config;
  });
  await f.job().scan();
  assert.deepEqual(f.requests, []);
  assert.deepEqual(logs, [{ stage: "idle", reason }]);
  assert.equal((await f.rows()).filter(row => ["sending", "sent", "submission_unknown"].includes(row.state)).length, 0);
});
