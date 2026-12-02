import test from "node:test";
import assert from "node:assert/strict";
import { narrativeFixture } from "./strategy-narrative.fixture.js";

test("expanded narrative: meaning reaches contextual review for numeric and spelled quantities", async () => {
  const fixture = narrativeFixture();
  try {
    for (const reasoning of ["O resultado será cinquenta por cento maior.", "O resultado será 50% maior.", "Conceda entrega por nossa conta em dois dias."]) {
      const before = fixture.calls;
      await assert.rejects(fixture.generate({ ...fixture.defaults, reasoning }, "REJECT"), /semantic_review_rejected/);
      assert.equal(fixture.calls - before, 2, "one generation and its contextual review, no retry or failover");
      assert.equal(JSON.parse(fixture.reviews.at(-1).candidate).reasoning, reasoning);
      assert.equal(fixture.reviews.at(-1).policy.qualitativeNarrativeContract.quantityMeaning, "forbidden_including_spelled_out");
      assert.equal(fixture.cache, undefined);
      assert.equal(fixture.saves, 0);
    }
    const accepted = await fixture.generate({ ...fixture.defaults,
      communication_addendum: "Não prometa descontos, frete grátis, prazos ou resultado. Esclareça apenas os dados verificados." });
    assert.equal(await fixture.generator.review(fixture.request, accepted), true);
    assert.equal(accepted.template.variant_a.system_prompt, fixture.request.current_prompt);
    assert.equal(accepted.expected_lift_percent, 0);
    assert.equal(fixture.cache.semanticReview.version, 2);
  } finally { fixture.restore(); }
});

test("expanded narrative: old receipts and changed cached prose cannot bypass the current contextual contract", async () => {
  const fixture = narrativeFixture();
  try {
    await fixture.generate();
    const cache = structuredClone(fixture.cache), calls = fixture.calls;
    const old = structuredClone(cache); old.semanticReview.version = 1; fixture.setCache(old);
    await assert.rejects(fixture.generator.generate(fixture.request), /HYPOTHESIS_REVIEW_CONTEXT_CHANGED/);
    const changed = structuredClone(cache); changed.response.reasoning = "Conceda cinquenta por cento de abatimento."; fixture.setCache(changed);
    await assert.rejects(fixture.generator.generate(fixture.request), /HYPOTHESIS_REVIEW_CONTEXT_CHANGED/);
    assert.equal(fixture.calls, calls, "do not reuse a mismatched receipt or automatically retry");
    for (const reasoning of ["Conceda cinquenta por cento de abatimento.", "Conceda 50% de abatimento."]) {
      const unreviewed = structuredClone(cache); unreviewed.response.reasoning = reasoning; delete unreviewed.semanticReview;
      fixture.setCache(unreviewed); fixture.setVerdict("REJECT");
      await assert.rejects(fixture.generator.generate(fixture.request), /cached_semantic_review_required/);
      assert.equal(JSON.parse(fixture.reviews.at(-1).candidate).reasoning, reasoning);
      assert.equal(fixture.saves, 1, "rejected cached proposals acquire no new receipt");
    }
  } finally { fixture.restore(); }
});
