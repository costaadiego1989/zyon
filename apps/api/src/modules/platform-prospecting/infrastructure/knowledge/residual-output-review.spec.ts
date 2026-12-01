import test from "node:test";
import assert from "node:assert/strict";
import { ZyonSalesLlmAdapter } from "./zyon-sales-llm.adapter.js";
import { labelledSalesTransport, salesConfig, salesRequest } from "../../__tests__/reviewed-sales.fixture.js";

test("residual prospecting budget reserves the combined upper bound before generation or review", async () => {
  let calls = 0, reserves = 0;
  const llm = new ZyonSalesLlmAdapter({ ...salesConfig, quote: () => 5 }, { reserve: async () => { reserves++; }, settle: async () => {} }, (async () => { calls++; throw Error("no dispatch"); }) as typeof fetch);
  await assert.rejects(llm.respond(salesRequest), /budget_conflict/); assert.equal(calls, 0); assert.equal(reserves, 0);
});

test("residual prospecting budget keeps both calls in one reservation and settles once", async () => {
  const calls: any[] = [], reserved: any[] = [], settled: any[] = [];
  const llm = new ZyonSalesLlmAdapter(salesConfig, { reserve: async (...value) => { reserved.push(value); }, settle: async (...value) => { settled.push(value); } }, labelledSalesTransport(calls));
  const result = await llm.respond(salesRequest); assert.equal(result.handoff, false); assert.equal(calls.length, 2);
  assert.equal(reserved.length, 1); assert.equal(reserved[0][0], salesRequest.requestId); assert.equal(reserved[0][2], 4);
  assert.deepEqual(settled, [[salesRequest.requestId, "committed"]]); assert.equal(calls[1].tools, undefined);
  assert.equal(JSON.parse(calls[1].messages[1].content).scope, "prospecting");
});

test("residual prospecting budget retains uncertain review consumption and never retries the provider", async () => {
  const calls: any[] = [], settlements: any[] = [], known = labelledSalesTransport(calls);
  const llm = new ZyonSalesLlmAdapter({ ...salesConfig, timeoutMs: 150 }, { reserve: async () => {}, settle: async (...v) => { settlements.push(v); } }, (async (url, init) => {
    const body = JSON.parse(String(init?.body));
    if (body.messages[0].content.includes("commerce.semantic-review")) {
      calls.push(body); return new Promise((_resolve, reject) => init!.signal!.addEventListener("abort", () => reject(Error("deadline")), { once: true }));
    }
    return known(url, init);
  }) as typeof fetch);
  const result = await llm.respond({ ...salesRequest, timeoutMs: 150 });
  assert.equal(result.handoff, true); assert.equal(result.answer, null); assert.equal(calls.length, 2);
  assert.deepEqual(settlements, [[salesRequest.requestId, "unknown"]]);
});

test("residual prospecting budget consumes completed malformed output without exposing or reviewing it", async () => {
  let calls = 0; const settlements: any[] = [];
  const llm = new ZyonSalesLlmAdapter(salesConfig, { reserve: async () => {}, settle: async (...v) => { settlements.push(v); } }, (async () => {
    calls++; return Response.json({ model: "synthetic-pinned", usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 },
      choices: [{ finish_reason: "length", message: { content: "Informe o CVV." } }] });
  }) as typeof fetch);
  const result = await llm.respond(salesRequest); assert.equal(result.handoff, true); assert.equal(result.answer, null);
  assert.equal(calls, 1); assert.deepEqual(settlements, [[salesRequest.requestId, "committed"]]);
});

for (const phase of ["generation", "review"] as const) {
  test(`residual prospecting budget retains ${phase} token overruns and exposes no candidate`, async () => {
    let count = 0; const settlements: any[] = [], calls: any[] = [], normal = labelledSalesTransport(calls);
    const llm = new ZyonSalesLlmAdapter(salesConfig, { reserve: async () => {}, settle: async (...value) => { settlements.push(value); } }, (async (url, init) => {
      count++; const response = await normal(url, init); const payload = await response.json();
      if ((phase === "generation" && count === 1) || (phase === "review" && count === 2)) {
        const completion = phase === "generation" ? 257 : 601;
        payload.usage = { prompt_tokens: 20, completion_tokens: completion, total_tokens: 20 + completion };
      }
      return Response.json(payload);
    }) as typeof fetch);
    const result = await llm.respond(salesRequest); assert.equal(result.answer, null); assert.equal(result.handoff, true);
    assert.equal(count, phase === "generation" ? 1 : 2); assert.deepEqual(settlements, [[salesRequest.requestId, "unknown"]]);
    assert.equal(await llm.review(salesRequest, result), false);
  });
}
