import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import { expandedTestPlan } from "./run-llm-expanded-tests.mjs";

test("FBC-06 native fallback proofs are registered once without live files", () => {
  const files = expandedTestPlan().flatMap(group => group.files);
  for (const file of ["packages/conversation-engine/src/fallback-context.spec.ts", "packages/conversation-engine/src/index.spec.ts",
    "apps/api/src/modules/checkout/infrastructure/adapters/fallback-context.spec.ts",
    "apps/api/src/modules/checkout/infrastructure/adapters/deterministic-conversation.adapter.spec.ts",
    "apps/api/tests/llm-source-context-audit.spec.ts", "apps/api/tests/llm-native-fallback-audit.spec.ts"]) {
    assert.equal(files.filter(candidate => candidate === file).length, 1, file);
  }
  assert.equal(new Set(files).size, files.length);
  assert.equal(files.some(file => file.endsWith(".live.spec.ts")), false);
});

test("FBC-06 predecessor report keeps its original source revision and unreviewed limits", () => {
  const archive = new URL("../../../.specs/features/llm-source-context-continuation/audit.json", import.meta.url);
  if (!fs.existsSync(archive)) return assert.equal(fs.existsSync(new URL("../../../.specs/features/llm-source-context-continuation/", import.meta.url)), false,
    "CI may omit the entire ignored feature archive; partial archives are invalid");
  const report = JSON.parse(fs.readFileSync(archive, "utf8"));
  assert.equal(report.revision, "dc40c5fc204f30a48373ee4ebb24354c159f5de9");
  assert.equal(report.inventory.sourceDigest, "90bc2af8f88f83ca664135313d2a051a1867cd97b663216a9535dc5a765cc4fd");
  assert.equal(report.inventory.occurrences, 3323);
  assert.equal(report.currentContextUnreviewedOccurrences, null);
  assert.equal(report.semanticAccuracy, "not_evaluated");
});
