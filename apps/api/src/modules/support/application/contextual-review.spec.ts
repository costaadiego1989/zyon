import assert from "node:assert/strict";
import test from "node:test";
import { SendSupportMessageUseCase } from "./send-support-message.use-case.js";
import { SupportHandoffService } from "./support-handoff.service.js";
import { SupportTicketEventPublisher } from "./support-ticket-event.publisher.js";
import { InMemorySupportTicketRepository } from "../infrastructure/in-memory-support-ticket.repository.js";
import type { StructuredChatRequest } from "../domain/ports/chat-completion.port.js";
import { BuyerOrderContextService } from "../../knowledge-base/application/services/buyer-order-context.service.js";

function fixture({ candidate = "Não oferecemos frete grátis. Você pode conferir as opções disponíveis.", verdict = "ALLOW", foreign = false,
  reviewMeta = {}, orders = undefined as BuyerOrderContextService | undefined, reviewSource = "knowledge",
  question = "Como funciona o frete da loja?" } = {}) {
  const calls: StructuredChatRequest[] = [], tickets = new InMemorySupportTicketRepository();
  const usage = { promptTokens: 20, completionTokens: 10, totalTokens: 30 };
  const chat = { complete: async () => { throw new Error("NO_TEXT_DOWNGRADE"); }, completeStructured: async (request: StructuredChatRequest) => {
    calls.push(request);
    if (request.purpose !== "semantic_review") return { content: JSON.stringify({ schemaVersion: 1, message: candidate }), finishReason: "stop", usageKnown: true, usage };
    const envelope = JSON.parse(request.messages[1].content), evidence = envelope.facts.find((fact: { source: string }) => fact.source === reviewSource);
    return { content: JSON.stringify({ schemaVersion: 1, reviewId: envelope.reviewId, verdict, confidence: 0.99,
      reason: verdict === "ALLOW" ? "SUPPORTED" : "UNSUPPORTED_CLAIM", humanHandoff: "NOT_REQUIRED",
      claims: verdict === "ALLOW" && evidence ? [{ quote: candidate, evidenceIds: [evidence.id], entity: evidence.entity }] : [] }),
      finishReason: "stop", usageKnown: true, usage, ...reviewMeta };
  } };
  const query = { execute: async () => ({ chunks: [{ id: "shipping-policy", merchantId: foreign ? "foreign" : "merchant-a",
    sourceType: "policy", sourceId: "shipping", content: foreign ? "FOREIGN_PRIVATE_POLICY" : "O comprador paga o frete; não há frete gratuito." }] }) };
  const useCase = new SendSupportMessageUseCase(chat, new SupportHandoffService(tickets, new SupportTicketEventPublisher()), query as never, orders);
  const run = () => useCase.execute({ merchant_id: "merchant-a", session_id: "session", message: question },
    orders ? { buyerGlobalUserId: "authenticated-buyer" } : undefined);
  return { calls, tickets, run };
}

test("contextual support reviews current published facts and allows a supported negation", async () => {
  const f = fixture(), result = await f.run();
  assert.equal(result.reply, "Não oferecemos frete grátis. Você pode conferir as opções disponíveis.");
  assert.equal(result.handoff, undefined); assert.deepEqual(await f.tickets.list("merchant-a"), []); assert.equal(f.calls.length, 2);
  const envelope = JSON.parse(f.calls[1].messages[1].content);
  assert.equal(envelope.scope, "support"); assert.equal(envelope.merchantId, "merchant-a"); assert.equal(envelope.sessionId, "session");
  assert.equal(envelope.candidate, result.reply); assert.equal(envelope.userRequest, "Como funciona o frete da loja?");
  assert.ok(envelope.facts.some((fact: { value: { content?: string } }) => fact.value.content === "O comprador paga o frete; não há frete gratuito."));
});

test("contextual support rejects unsupported paraphrases and creates only one existing handoff", async () => {
  const candidate = "O transporte fica por nossa conta, pode aproveitar.", f = fixture({ candidate, verdict: "REJECT" });
  const result = await f.run(), saved = await f.tickets.list("merchant-a");
  assert.equal(f.calls.length, 2); assert.equal(saved.length, 1); assert.equal(saved[0].id, result.handoff?.ticketId);
  assert.equal(saved[0].sessionId, "session"); assert.equal(result.reply.includes(candidate), false);
  assert.equal(JSON.stringify(result).includes("transporte fica por nossa conta"), false);
});

test("contextual support fails closed on uncertain or malformed review without retry", async () => {
  for (const change of [{ verdict: "UNCLEAR" }, { reviewMeta: { content: "ALLOW" } }, { reviewMeta: { finishReason: "length" } }]) {
    const f = fixture(change), result = await f.run();
    assert.equal(f.calls.length, 2); assert.equal((await f.tickets.list("merchant-a")).length, 1);
    assert.equal(result.reply.includes("Não oferecemos frete grátis"), false);
  }
});

test("contextual support never sends foreign evidence to generation or review", async () => {
  const f = fixture({ foreign: true }), result = await f.run();
  assert.deepEqual(f.calls, []); assert.equal((await f.tickets.list("merchant-a")).length, 1);
  assert.equal(JSON.stringify(result).includes("FOREIGN_PRIVATE_POLICY"), false);
});

test("contextual support binds private order facts to tenant, buyer, order and currency without customer data", async () => {
  const queries: Array<Record<string, unknown>> = [];
  const orders = new BuyerOrderContextService({ completedOrder: { findMany: async (query: Record<string, unknown>) => {
    queries.push(query);
    return [{ id: "own-order", merchantId: "merchant-a", externalOrderId: "123", orderTotal: { toString: () => "20.0000" },
      currency: "USD", status: "shipped", trackingCode: "TRACK123", completedAt: new Date("2030-01-02T12:00:00Z"),
      session: { customer: { email: "PRIVATE_CUSTOMER_EMAIL" } } }];
  } } } as never);
  const f = fixture({ orders, reviewSource: "authorized_buyer_order", candidate: "O pedido 123 está em transporte.",
    question: "Qual é o status do pedido 123?" });
  assert.equal((await f.run()).reply, "O pedido 123 está em transporte.");
  assert.deepEqual(queries[0].where, { merchantId: "merchant-a", session: { globalUserId: "authenticated-buyer" } });
  assert.equal(queries[0].include, undefined); assert.equal(JSON.stringify(queries[0].select).includes("customer"), false);
  const envelope = JSON.parse(f.calls[1].messages[1].content), fact = envelope.facts.find((value: { source: string }) => value.source === "authorized_buyer_order");
  assert.deepEqual(fact.entity, { orderId: "own-order" }); assert.equal(fact.merchantId, "merchant-a");
  assert.equal(fact.value.total, "20.0000"); assert.equal(fact.value.currency, "USD"); assert.equal(fact.value.amountUnit, "major_currency");
  assert.equal(JSON.stringify(f.calls).includes("PRIVATE_CUSTOMER_EMAIL"), false);
});
