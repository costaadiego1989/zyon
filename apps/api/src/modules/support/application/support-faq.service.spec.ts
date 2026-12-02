import test from "node:test";
import assert from "node:assert/strict";
import { faqLookup } from "./support-faq.service.js";

const item = (id: string, question: string, answer = "answer " + id) => ({
  id,
  question,
  answer
});

test("faqLookup returns null when no items configured", () => {
  assert.equal(faqLookup("anything", []), null);
});

test("faqLookup does not turn free-text keyword overlap into a selection", () => {
  const items = [
    item("faq_track", "Como rastrear meu pedido"),
    item("faq_return", "Posso devolver um produto"),
    item("faq_payment", "Quais formas de pagamento aceitas")
  ];

  assert.equal(faqLookup("como rastrear pedido", items), null);
  assert.equal(faqLookup("posso devolver produto", items), null);
  assert.equal(faqLookup("formas pagamento aceitas", items), null);
});

test("faqLookup does not infer an identity from a similar word", () => {
  const items = [item("faq_track", "Como rastrear meu pedido")];

  assert.equal(faqLookup("como rastreador pedido", items), null);
});

test("faqLookup does not treat partial word overlap as identity", () => {
  const items = [item("faq_short", "Problem with payment?")];

  assert.equal(faqLookup("I have payment problems", items), null);
  assert.equal(faqLookup("payment only", items), null);
});

test("faqLookup declines free text independently of keyword count", () => {
  const items = [
    item("faq_track", "Como rastrear meu pedido"),
    item("faq_payment", "Quais formas de pagamento aceitas")
  ];

  assert.equal(faqLookup("pedido avulso", items), null);
});

test("faqLookup does not approve the highest lexical score", () => {
  const items = [
    item("faq_a", "Como rastrear meu pedido rapidamente"),
    item("faq_b", "Como rastrear meu pedido")
  ];

  const best = faqLookup("como rastrear meu pedido rapidamente", items);
  assert.equal(best, null);
});

test("faqLookup does not strip punctuation to infer a selection", () => {
  const items = [item("faq_track", "Como rastrear - meu pedido??")];

  assert.equal(faqLookup("como rastrear meu pedido", items), null);
});

test("faqLookup does not mutate input items", () => {
  const items = [item("faq_track", "Como rastrear meu pedido")];
  const before = JSON.stringify(items);
  faqLookup("como rastrear meu pedido", items);
  assert.equal(JSON.stringify(items), before);
});

test("faqLookup preserves an explicit current FAQ ID without inferring relevance from prose", () => {
 const items=[item("faq_track","Track order")];
 assert.equal(faqLookup("faq_track",items),"answer faq_track");
 assert.equal(faqLookup("foreign_faq",items),null);
});
