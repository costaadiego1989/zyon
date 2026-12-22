import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { configureAiMetering, meteredAiFetch, type AiMeteringContext } from "../../../../shared/ai-metering.js";
import { recoveryDatabase } from "../../__tests__/recovery-database.js";
import { PrismaRecoveryTemplateLifecycleRepository } from "../../../whatsapp-templates/infrastructure/repositories/prisma-recovery-template-lifecycle.repository.js";
import { RecoveryTemplateLifecycleUseCase } from "../../../whatsapp-templates/application/use-cases/recovery-template-lifecycle.use-case.js";
import { GenerateRecoveryTemplatesUseCase } from "./generate-recovery-templates.use-case.js";

const tones = {
  email: { expectedRevision: 1, tone: "custom", customTone: "Breve e leve; telefone 90000‑0000; CPF 123.456.789-01; https://shop.test/r/private" },
  whatsapp: { expectedRevision: 0, tone: "inherit" },
} as const;
const reply = {
  email: { subject: "{{storeName}} | Lembrete", body: "Olá {{buyerName}}. Acesse o carrinho da {{storeName}} em {{link}}." },
  whatsapp: { body: "Olá {{buyerName}}. A {{storeName}} convida a revisar sua compra em {{link}} quando preferir." },
};

async function fixture(t: TestContext) {
  const { prisma } = await recoveryDatabase(t);
  const repo = new PrismaRecoveryTemplateLifecycleRepository(prisma);
  const email = { step: 1, channel: "email", tone: "friendly", expectedRevision: 0, ...reply.email } as const;
  await repo.saveStep("store-a", "author", email, null);
  await repo.saveStep("store-a", "author", { ...email, step: 2 }, null);
  const submissions: string[] = [];
  const lifecycle = new RecoveryTemplateLifecycleUseCase(repo, {
    async createAndSubmit() { submissions.push("submit"); throw new Error(); },
    async syncStatus() { submissions.push("sync"); throw new Error(); },
  }, {} as ConstructorParameters<typeof RecoveryTemplateLifecycleUseCase>[2]);
  const requests: string[] = [];
  const metered: AiMeteringContext[] = [];
  const cleanup = configureAiMetering({
    async fetch(context) { metered.push(context); return Response.json({}); },
  }, () => undefined);
  t.after(cleanup);
  const chatTransport = meteredAiFetch("cart_recovery", async () => { throw new Error("unmetered"); });
  const state = {
    persona: "Gentil; (11) 99999-1234; contato@loja.test", body: reply.whatsapp.body, verdict: "ALLOW",
    onGenerate: async () => {},
  };
  const generator = new GenerateRecoveryTemplatesUseCase({
    async complete() { throw new Error("unstructured"); },
    async completeStructured(request) {
      requests.push(JSON.stringify(request.messages));
      await chatTransport("https://ai.invalid/chat/completions");
      const usage = { promptTokens: 20, completionTokens: 8, totalTokens: 28 };
      if (request.purpose === "semantic_review") {
        const reviewId = JSON.parse(request.messages[1].content).reviewId;
        return { content: JSON.stringify({ schemaVersion: 1, reviewId, verdict: state.verdict,
          confidence: 1, reason: state.verdict === "ALLOW" ? "SUPPORTED" : "UNSUPPORTED_CLAIM", claims: [] }),
          finishReason: "stop", usageKnown: true, usage };
      }
      await state.onGenerate();
      return { content: JSON.stringify({ schemaVersion: 1, email: reply.email, whatsapp: { body: state.body }, step: 2, status: "approved" }),
        finishReason: "stop", usageKnown: true, usage };
    },
  }, { async getProfile() { return { name: "Perfil privado", phone: "11999991234" }; } } as unknown as ConstructorParameters<typeof GenerateRecoveryTemplatesUseCase>[1],
  lifecycle, { async findForMerchant() { return { identity: { tone: "technical", persona: state.persona }, checkoutSettings: {} }; } });
  return { prisma, repo, email, submissions, requests, metered, state, generator };
}

test("Zyon_MSG_03", async t => {
  const { generator, prisma, requests, submissions, metered } = await fixture(t);
  const saved = await prisma.recoveryTemplateVersion.findMany({ orderBy: { step: "asc" } });
  const selections = await prisma.recoveryTemplateSelection.findMany({ orderBy: { step: "asc" } });
  assert.deepEqual(await generator.execute("store-a", 1, tones), { source: "ai", step: 1, ...reply });
  assert.equal(requests.length, 2);
  const context = JSON.parse(JSON.parse(requests[0])[1].content);
  assert.equal(context.step, 1);
  assert.match(context.stage, /24/);
  assert.match(context.tones.email, /Breve e leve/);
  assert.match(context.tones.whatsapp, /technical/);
  assert.match(context.tones.whatsapp, /Gentil/);
  assert.doesNotMatch(context.tones.whatsapp, /Breve e leve/);
  assert.doesNotMatch(requests.join(" "), /Perfil privado|90000|99999|123\.456|123456789|shop\.test|private|contato@|loja\.test|https?:\/\//i);
  for (const literal of ["{{link}}", "{{buyerName}}", "{{storeName}}"]) assert.ok(requests[0].includes(literal));
  assert.deepEqual(metered.map(m => [m.merchantId, m.source, m.phase]), [
    ["store-a", "cart_recovery", undefined], ["store-a", "cart_recovery", "semantic_review"],
  ]);
  assert.deepEqual(await prisma.recoveryTemplateVersion.findMany({ orderBy: { step: "asc" } }), saved);
  assert.deepEqual(await prisma.recoveryTemplateSelection.findMany({ orderBy: { step: "asc" } }), selections);
  assert.deepEqual(submissions, []);
  assert.equal(await prisma.recoveryAttempt.count(), 0);
});

test("a revision change or inherited tone change while generating invalidates the preview", async t => {
  const { state, generator, repo, email, requests } = await fixture(t);
  state.onGenerate = async () => { state.persona = "Mudou"; };
  await assert.rejects(generator.execute("store-a", 1, tones), /template_revision_conflict/);
  state.onGenerate = async () => { await repo.saveStep("store-a", "other", { ...email, expectedRevision: 1 }, null); };
  await assert.rejects(generator.execute("store-a", 1, tones), /template_revision_conflict/);
  const count = requests.length;
  await assert.rejects(generator.execute("store-a", 1, tones), /template_revision_conflict/);
  assert.equal(requests.length, count);
});

test("invalid step, unsupported tone and sensitive style alone are refused before generation", async t => {
  const { generator, requests } = await fixture(t);
  await assert.rejects(generator.execute("store-a", 3, tones), /invalid_recovery_step/);
  for (const email of [{ expectedRevision: 1, tone: "unknown" }, { ...tones.email, customTone: "11 98888-1234" },
    { expectedRevision: 1, tone: "custom", customTone: "  " }]) {
    await assert.rejects(generator.execute("store-a", 1, { ...tones, email }), /invalid_recovery_tone/);
  }
  assert.equal(requests.length, 0);
});

test("the model cannot forward a phone number for review, replace the link, or bypass a rejected review", async t => {
  const { generator, state, requests } = await fixture(t);
  for (const leak of ["(11) 99999-0000", "123.456.789-00", "loja.test/cart", "{{price}}"]) {
    state.body = reply.whatsapp.body + " " + leak;
    await assert.rejects(generator.execute("store-a", 1, tones), /generation_unavailable/);
  }
  assert.equal(requests.length, 4);
  state.body = reply.whatsapp.body;
  state.verdict = "REJECT";
  await assert.rejects(generator.execute("store-a", 1, tones), /generation_unavailable/);
  assert.equal(requests.length, 6);
});
