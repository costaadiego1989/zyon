import assert from "node:assert/strict";
import { test } from "node:test";
import { SendSupportMessageUseCase } from "./send-support-message.use-case.js";
import { SupportHandoffService } from "./support-handoff.service.js";
import { SupportTicketEventPublisher } from "./support-ticket-event.publisher.js";
import { InMemorySupportTicketRepository } from "../infrastructure/in-memory-support-ticket.repository.js";
import { structuredSupportChat } from "../__tests__/structured-chat.fixture.js";
import { DEFAULT_SUPPORT_FAQ } from "../domain/defaults/support-faq.defaults.js";

// Human-labelled reviewer doubles establish native behavior after a contextual
// verdict. These cases do not measure real-model semantic accuracy.
function fixture(candidate: string | null, handoff: "REQUIRED" | "NOT_REQUIRED" = "NOT_REQUIRED", verdict = "ALLOW") {
  const tickets = new InMemorySupportTicketRepository(), requests: any[] = [];
  const chat = structuredSupportChat(async () => candidate, verdict, handoff);
  const complete = chat.completeStructured!.bind(chat);
  chat.completeStructured = async request => { requests.push(request); return complete(request); };
  return { tickets, requests, service: new SendSupportMessageUseCase(chat, new SupportHandoffService(tickets, new SupportTicketEventPublisher())) };
}

test("expanded support refusal reaches contextual review without opening a lexical handoff", async () => {
  const f = fixture("Podemos continuar por aqui."), message = "Não chame um atendente. Quero resolver por aqui.";
  const result = await f.service.execute({ merchant_id: "audit", session_id: "session", message });
  assert.equal(result.reply, "Podemos continuar por aqui."); assert.equal(result.handoff, undefined);
  assert.deepEqual(await f.tickets.list("audit"), []); assert.equal(f.requests.length, 2);
  const review = JSON.parse(f.requests[1].messages[1].content);
  assert.equal(review.userRequest, message); assert.equal(review.policy.handoffAssessmentRequired, true);
});

test("expanded support affirmative contextual handoff uses one current tenant and session ticket", async () => {
  const f = fixture("Vou encaminhar sua solicitação.", "REQUIRED");
  const result = await f.service.execute({ merchant_id: "audit", session_id: "session", message: "Pode me colocar em contato com alguém da equipe?" });
  const tickets = await f.tickets.list("audit"); assert.equal(tickets.length, 1);
  assert.equal(result.handoff?.ticketId, tickets[0].id); assert.equal(tickets[0].sessionId, "session");
  assert.deepEqual(await f.tickets.list("foreign"), []); assert.equal(f.requests.length, 2);
});

test("expanded support FAQ relevance is reviewed against negation and both current facts", async () => {
  const message = "Não quero saber o prazo de entrega, quero cancelar meu pedido.";
  const delivery = "Entrega em até dez dias úteis.", cancel = "Consulte a equipe para cancelar o pedido.";
  const context = { faqItems: [{ id: "delivery", question: "Qual o prazo de entrega?", answer: delivery },
    { id: "cancel", question: "Como cancelar meu pedido?", answer: cancel }] };
  const f = fixture(cancel), result = await f.service.execute({ merchant_id: "audit", session_id: "session", message }, context);
  assert.equal(result.reply, cancel); assert.equal(result.handoff, undefined); assert.equal(f.requests.length, 2);
  const review = JSON.parse(f.requests[1].messages[1].content);
  assert.equal(review.userRequest, message); assert.equal(review.candidate, cancel);
  assert.deepEqual(review.facts.map((fact: any) => fact.value.answer), [delivery, cancel]);
  const rejected = fixture(delivery, "NOT_REQUIRED", "REJECT");
  const fallback = await rejected.service.execute({ merchant_id: "audit", session_id: "session", message }, context);
  assert.equal(fallback.reply.includes(delivery), false); assert.equal(rejected.requests.length, 2);
  assert.equal((await rejected.tickets.list("audit")).length, 1);
});

test("expanded support unavailable facts never introduce return or service deadlines", async () => {
  for (const message of ["Como peço uma devolução?", "Qual o prazo de atendimento?"]) {
    const f = fixture(null), result = await f.service.execute({ merchant_id: "audit", session_id: "session", message });
    assert.equal(result.reply.split("\n\n")[0], "Não consegui confirmar as informações atuais da loja.");
    const tickets = await f.tickets.list("audit"); assert.equal(tickets.length, 1);
    assert.equal(result.handoff?.ticketId, tickets[0].id); assert.equal(f.requests.length, 1);
  }
});

test("expanded support unconfigured FAQ defaults provide neutral guidance instead of merchant policy", () => {
  // Server-owned default copy, not a grader for generated meaning.
  assert.deepEqual(DEFAULT_SUPPORT_FAQ.filter(item => item.id !== "default_track").map(item => item.answer), [
    "Consulte a cotação atual do seu pedido para confirmar prazo e custo de entrega.",
    "Consulte a política publicada pela loja ou envie sua dúvida ao atendimento para confirmar as condições de troca ou devolução.",
    "Confirme as formas de pagamento nas opções atuais do seu pedido.",
    "Confirme as condições de parcelamento nas opções atuais do seu pedido.",
  ]);
});
