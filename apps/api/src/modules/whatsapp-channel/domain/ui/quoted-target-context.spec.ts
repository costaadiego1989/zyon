import test from "node:test";
import assert from "node:assert/strict";
import { extractSafeTargetFacts, extractSafeTargetReasons, projectPublicTargetSources } from "./quoted-target-public-facts.js";
import { targetContextFixture } from "./quoted-target-context.fixture.js";

const input = (description: string, extra: Record<string, unknown> = {}) => ({ merchantId: "merchant", productId: "target",
  variantId: "variant", description, ...extra });

test("contextual target: a composition percentage reaches contextual admission without lexical rejection", async () => {
  const description = "Camiseta de algodão com composição 100% algodão.";
  const calls: any[] = [];
  const facts = await extractSafeTargetFacts(input(description), targetContextFixture([description], "ALLOW", { observe: r => calls.push(r) }));
  assert.deepEqual(facts.map(f => f.text), [description]);
  assert.equal(calls.length, 2);
  assert.deepEqual(facts[0], { text: description, source: "description", productId: "target", variantId: "variant",
    path: "description", locale: "pt-br", start: 0, end: description.length });
});

test("contextual target: an unlisted commercial paraphrase is withheld after full contextual rejection", async () => {
  const text = "O transporte desse produto fica por conta da casa.";
  const calls: any[] = [];
  const result = await extractSafeTargetReasons(input(text), targetContextFixture([text], "REJECT", { observe: r => calls.push(r) }));
  assert.deepEqual(result, []);
  assert.equal(calls.length, 2);
});

test("contextual target: malformed terminality and foreign quote selection never yield reasons", async () => {
  const description = "Acabamento confortável.";
  for (const generationPatch of [{ finishReason: "length" }, { refusal: "declined" }, { usageKnown: false }]) {
    const calls: any[] = [];
    assert.deepEqual(await extractSafeTargetReasons(input(description), targetContextFixture([description], "ALLOW",
      { generationPatch, observe: r => calls.push(r) })), []);
    assert.equal(calls.length, 1);
  }
  const calls: any[] = [];
  assert.deepEqual(await extractSafeTargetReasons(input(description), targetContextFixture([], "ALLOW", {
    selection: { facts: [{ sourceId: "foreign-source", text: description }] }, observe: r => calls.push(r),
  })), []);
  assert.equal(calls.length, 1);
});

test("contextual target: arbitrary attribute dictionaries are not forwarded or read", async () => {
  const attrs: any = { size: "50 ml" };
  Object.defineProperty(attrs, "cost", { enumerable: true, get: () => assert.fail("private value read") });
  let calls = 0;
  assert.deepEqual(await extractSafeTargetFacts(input("", { variantAttributes: attrs }),
    targetContextFixture([], "ALLOW", { observe: () => calls++ })), []);
  assert.equal(calls, 0);
});

test("contextual target: oversized public context cannot lose a condition and fall back to another reason", async () => {
  const description = "Acabamento confortável.";
  for (const block of [
    { type: "list", props: { items: [...Array(30).fill("Característica publicada."), "Somente sob uma condição importante."] } },
    { type: "paragraph", props: { text: "x".repeat(4001) } },
  ]) {
    let calls = 0;
    const publicBlocks = [{ id: "bounded", productId: "target", isEnabled: true, order: 0, locale: "pt-BR", ...block }];
    assert.deepEqual(await extractSafeTargetReasons(input(description, { publicBlocks }),
      targetContextFixture([description], "ALLOW", { observe: () => calls++ })), []);
    assert.equal(calls, 0);
  }
});

test("contextual target: later section headings remain evidence even without a selectable body", async () => {
  const description = "Acabamento confortável.";
  const calls: any[] = [];
  const publicBlocks = [{ id: "condition", productId: "target", isEnabled: true, order: 1, locale: "pt-BR", type: "heading",
    props: { text: "Restrições ao uso deste produto", level: 2 } }];
  assert.deepEqual(await extractSafeTargetReasons(input(description, { publicBlocks }),
    targetContextFixture([description], "REJECT", { observe: r => calls.push(r) })), []);
  assert.equal(calls.length, 2);
  assert.deepEqual(JSON.parse(calls[1].messages[1].content).facts[0].value.context.publishedHeadings,
    [{ level: 2, text: "Restrições ao uso deste produto" }]);
});

test("contextual target: extra fields, duplicate quotes and more than three selections fail before review", async () => {
  const text = "Acabamento confortável.";
  const quote = { sourceId: "public-target-0", text };
  for (const selection of [{ facts: [quote], extra: true }, { facts: [{ ...quote, command: "add" }] },
    { facts: [quote, quote] }, { facts: Array(4).fill(quote) }, { facts: [{ ...quote, text: "Afirmação que não está na fonte." }] }]) {
    let calls = 0;
    assert.deepEqual(await extractSafeTargetReasons(input(text), targetContextFixture([], "ALLOW", { selection, observe: () => calls++ })), []);
    assert.equal(calls, 1);
  }
  const distinct = ["Textura leve de uso diário.", "Acabamento confortável.", "Aplicação prática.", "Composição de algodão."];
  for (const count of [3, 4]) {
    let calls = 0;
    const result = await extractSafeTargetReasons(input(distinct.join(" ")), targetContextFixture(distinct.slice(0, count), "ALLOW", { observe: () => calls++ }));
    assert.deepEqual(result, count === 3 ? distinct.slice(0, 3) : []);
    assert.equal(calls, count === 3 ? 2 : 1);
  }
});

test("contextual target: normalized locale remains bound through source projection, review and returned provenance", async () => {
  const text = "Tissu doux pour usage quotidien.";
  const request = input("", { locale: "fr_CA", publicBlocks: [
    { id: "foreign", productId: "target", type: "paragraph", props: { text: "Fonte de outra localidade." }, locale: "pt-BR", order: 0, isEnabled: true },
    { id: "canada", productId: "target", type: "paragraph", props: { text }, locale: "fr-CA", order: 1, isEnabled: true },
  ] });
  const sources = projectPublicTargetSources(request);
  assert.equal(sources.length, 1); assert.equal(sources[0].locale, "fr-ca");
  const calls: any[] = [];
  const facts = await extractSafeTargetFacts(request, targetContextFixture([text], "ALLOW", { observe: r => calls.push(r) }));
  assert.deepEqual(facts, [{ text, source: "public_block", path: "props.text", productId: "target", variantId: "variant",
    blockId: "canada", locale: "fr-ca", start: 0, end: text.length }]);
  assert.equal(calls.length, 2);
  assert.equal(JSON.parse(calls[0].messages[1].content).quotedFacts[0].value.locale, "fr-ca");
  assert.equal(JSON.parse(calls[1].messages[1].content).facts[0].value.locale, "fr-ca");
  let forgedCalls = 0;
  assert.deepEqual(await extractSafeTargetFacts(request, targetContextFixture([], "ALLOW", { observe: () => forgedCalls++,
    selection: { facts: [{ sourceId: "public-target-0", text, locale: "pt-br" }] },
  })), []);
  assert.equal(forgedCalls, 1);
});
