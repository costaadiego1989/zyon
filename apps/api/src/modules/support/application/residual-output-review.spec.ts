import test from "node:test";
import assert from "node:assert/strict";
import { SendSupportMessageUseCase } from "./send-support-message.use-case.js";
import { SupportHandoffService } from "./support-handoff.service.js";
import { SupportTicketEventPublisher } from "./support-ticket-event.publisher.js";
import { InMemorySupportTicketRepository } from "../infrastructure/in-memory-support-ticket.repository.js";

for (const item of [
  { assessment: "NOT_REQUIRED", candidate: "A equipe publicou as instruções. Não é preciso entrar em contato para consultar o pedido.", ticket: false },
  { assessment: "REQUIRED", candidate: "Esse ajuste precisa da análise de uma pessoa. Vou encaminhar o atendimento.", ticket: true },
  { assessment: "UNCLEAR", candidate: "A equipe talvez possa resolver.", ticket: true },
  { assessment: undefined, candidate: "Texto sem decisão de encaminhamento.", ticket: true },
]) {
  test(`residual support consumes explicit ${item.assessment ?? "missing"} handoff assessment without keyword grading`, async () => {
    const tickets = new InMemorySupportTicketRepository(), requests: any[] = [];
    const chat = { complete: async () => null, completeStructured: async (request: any) => {
      requests.push(request); const review = request.purpose === "semantic_review" ? JSON.parse(request.messages[1].content) : undefined;
      return { content: JSON.stringify(review ? { schemaVersion: 1, reviewId: review.reviewId, verdict: "ALLOW", confidence: 1,
        reason: "SUPPORTED", claims: [], ...(item.assessment ? { humanHandoff: item.assessment } : {}) }
        : { schemaVersion: 1, message: item.candidate }), finishReason: "stop", usageKnown: true,
        usage: { promptTokens: 20, completionTokens: 10, totalTokens: 30 } };
    } };
    const useCase = new SendSupportMessageUseCase(chat, new SupportHandoffService(tickets, new SupportTicketEventPublisher()));
    const result = await useCase.execute({ merchant_id: "m", session_id: "s", message: "Onde consulto as informações do pedido?" });
    const saved = await tickets.list("m"); assert.equal(saved.length, item.ticket ? 1 : 0);
    assert.equal(Boolean(result.handoff), item.ticket); assert.equal(requests.length, 2);
    if (item.assessment === "REQUIRED" || item.assessment === "NOT_REQUIRED") assert.ok(result.reply.startsWith(item.candidate));
    else assert.equal(result.reply.includes(item.candidate), false);
    const envelope = JSON.parse(requests[1].messages[1].content);
    assert.equal(envelope.policy.handoffAssessmentRequired, true); assert.equal(envelope.merchantId, "m"); assert.equal(envelope.sessionId, "s");
  });
}
