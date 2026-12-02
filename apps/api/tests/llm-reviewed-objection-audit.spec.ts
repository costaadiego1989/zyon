import assert from "node:assert/strict";
import test from "node:test";
import { objectionArchiveBytes, reviewedObjectionAudit } from "./llm-reviewed-objection-audit.mjs";
import { expandedTestPlan } from "./run-llm-expanded-tests.mjs";

test("OBC-08 audit preserves archived bytes and separates syntax from model quality", () => {
  const before = objectionArchiveBytes();
  const report = reviewedObjectionAudit({ persist: true });
  assert.deepEqual(objectionArchiveBytes(), before);
  assert.equal(report.semanticAccuracy, "not_evaluated"); assert.equal(report.currentUnreviewedContext, null);
  assert.equal(report.source.syntaxCountsAreDefects, false); assert.equal(report.source.currentRegexLiterals, 2);
  if (report.source.previousRegexLiterals !== null) assert.equal(report.source.previousRegexLiterals, 6);
  assert.equal(report.classification.source, "requested_completed_contextual_review");
  assert.equal(report.classification.additionalClassifierRequests, 0); assert.equal(report.classification.grantsActions, false);
  assert.equal(report.tracedConsumers.length, 5);
  for (const consumer of report.tracedConsumers) assert.equal(consumer.lexicalClassifierCalls, 0, consumer.file);
});

test("OBC-07 migrated lexical scenarios retain every native test call", () => {
  const report = reviewedObjectionAudit();
  assert.equal(report.migrations.length, 3);
  for (const migration of report.migrations) {
    assert.ok(migration.after > 0, migration.file);
    if (migration.before !== null) assert.equal(migration.after, migration.before, migration.file);
  }
});

test("OBC-08 guarded suite selects review, receipt, SDK and actual consumers exactly once", () => {
  const files = expandedTestPlan().flatMap(group => group.files);
  for (const file of ["apps/api/src/shared/llm/reviewed-objection.spec.ts", "packages/conversation-engine/src/reviewed-objection.spec.ts",
    "packages/conversation-engine/src/langgraph/langgraph-agent.spec.ts", "apps/api/src/modules/checkout/infrastructure/adapters/reviewed-objection.spec.ts",
    "apps/api/tests/llm-reviewed-objection-audit.spec.ts"]) assert.equal(files.filter(candidate => candidate === file).length, 1, file);
  assert.equal(new Set(files).size, files.length); assert.equal(files.some(file => file.endsWith(".live.spec.ts")), false);
});
