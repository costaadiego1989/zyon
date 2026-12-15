import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { TestKnowledgeUseCase } from "./test-knowledge.use-case.js";
import type { Admission } from "../../domain/ports/test-quota.port.js";
const quota = { limit: 20, remaining: 19, renewsAt: "2027-01-01T03:00:00Z" };
function fixture(mode = "normal") {
  const transitions: string[] = [],
    calls: string[][] = [];
  const service = new TestKnowledgeUseCase(
    {
      status: async () => quota,
      reserve: async (merchantId, requestId): Promise<Admission> =>
        mode === "exhausted"
          ? { status: "exhausted", quota: { ...quota, remaining: 0 } }
          : {
              status: "reserved",
              quota,
              slot: { merchantId, requestId, cycle: "2026-12-01" },
            },
      transition: async (_, status) => {
        transitions.push(status);
      },
    },
    {
      execute: async () => ({
        chunks: [],
        status: "ready",
        evidence: ["other", "store"]
          .slice(0, mode === "empty" ? 1 : 2)
          .map((merchantId) => ({
            content: "Política " + merchantId,
            provenance: {
              merchantId,
              publicationState: "published",
              sourceType: "policy",
              sourceId: "delivery",
            },
          })) as never,
      }),
    },
    {
      select: async (_, __, ___, texts, start) => {
        calls.push(texts);
        if (mode === "offline") throw Error();
        await start();
        if (mode === "timeout") throw Error();
        return [0, 10, 0];
      },
    }
  );
  return {
    run: () =>
      service.execute("store", {
        requestId: randomUUID(),
        question: "Como funciona?",
      }),
    calls,
    transitions,
  };
}
test("RAG-02 RAG-08 answers only with authorized evidence and ignores invented indexes", async () => {
  const f = fixture();
  const result = await f.run();
  assert.deepEqual(f.calls, [["Política store"]]);
  assert.equal(result.answer, "Política store");
  assert.deepEqual(result.sources, [{ type: "policy", id: "delivery" }]);
  assert.deepEqual(f.transitions, ["started", "completed"]);
});
test("RAG-03 no authorized sources means no model call", async () => {
  const f = fixture("empty");
  const result = await f.run();
  assert.equal(result.status, "insufficient");
  assert.deepEqual(result.sources, []);
  assert.deepEqual(f.calls, []);
  assert.deepEqual(f.transitions, ["released"]);
});
test("RAG-05 exhausted quota precedes inference", async () => {
  const f = fixture("exhausted");
  assert.equal((await f.run()).quota.remaining, 0);
  assert.equal(f.calls.length, 0);
});
for (const mode of ["offline", "timeout"])
  test("RAG-08 " + mode, async () => {
    const f = fixture(mode);
    await assert.rejects(f.run());
    assert.deepEqual(
      f.transitions,
      mode === "offline" ? ["released"] : ["started", "unknown"]
    );
  });
