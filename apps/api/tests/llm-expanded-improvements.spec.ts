import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createExpandedTestEnvironment, expandedTestPlan } from "./run-llm-expanded-tests.mjs";
import { reconcileExpandedInventory } from "./reconcile-llm-expanded-inventory.mjs";

test("expanded coverage: registered defaults preserve admission, identity and effect regressions without live suites", () => {
  const files = expandedTestPlan().flatMap((group: any) => group.files);
  for (const required of ["send-store-message.contract.spec.ts", "storefront-scope-agent.spec.ts", "expanded-draft.spec.ts",
    "strategy-planner-generator.spec.ts", "llm-expanded-evaluation.spec.ts", "checkout-native-contact.spec.ts", "variant-selection.spec.ts", "support-failure.spec.ts",
    "checkout-customer-correction.spec.ts", "prisma-checkout.session-anchor.spec.ts"]) {
    assert.ok(files.some((file: string) => file.endsWith(required)), required);
  }
  assert.equal(new Set(files).size, files.length);
  assert.equal(files.some((file: string) => file.endsWith(".live.spec.ts")), false);
  assert.ok(files.every((file: string) => fs.existsSync(new URL("../../../" + file, import.meta.url))));
  const manifest = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.ok(manifest.scripts["test:llm-expanded"].includes("run-llm-expanded-tests.mjs"));
  assert.ok(expandedTestPlan({ sql: true }).some((group: any) => group.kind === "owned_loopback_sql"));
});

test("expanded coverage: guarded runner removes inherited provider credentials and live switches", () => {
  const env = createExpandedTestEnvironment({ PATH: "preserved", OPENAI_API_KEY: "fixture-secret", DEEPSEEK_API_KEY: "fixture-secret",
    DATABASE_URL: "postgresql://user:fixture@remote.invalid/db", NODE_OPTIONS: "--inspect", RUN_AI_GOVERNANCE_LIVE: "1", ZYON_SALES_LIVE: "1" });
  assert.equal(env.PATH, "preserved");
  for (const key of ["OPENAI_API_KEY", "DEEPSEEK_API_KEY", "DATABASE_URL", "RUN_AI_GOVERNANCE_LIVE", "ZYON_SALES_LIVE"]) assert.equal(env[key], undefined);
  assert.ok(env.NODE_OPTIONS.includes("test-network-guard.mjs"));
  assert.equal(env.NODE_ENV, "test");
  assert.throws(() => createExpandedTestEnvironment({ PROSPECTING_TEST_DATABASE_URL: "postgresql://user:fixture@remote.invalid/db" }), /loopback/);
});

test("expanded coverage: fresh syntax inventory retains scope limits and cannot certify semantic accuracy", () => {
  const report = reconcileExpandedInventory({ persist: false });
  assert.equal(report.evidence, "syntax_inventory_only");
  assert.equal(report.occurrencesAreDefects, false);
  assert.equal(report.semanticAccuracy, "not_evaluated");
  assert.equal(report.baseline.revision, "7cf8fa6279bf06c6c66a69a22c85f124ae2bface");
  assert.equal(report.baseline.contextUnreviewedOccurrences, 2752);
  assert.equal(report.currentContextUnreviewedOccurrences, null, "do not infer semantic closure from changed syntax counts");
  assert.ok(report.current.sourceFilesScanned > 0);
  assert.equal(report.current.sourceDigest.length, 64);
  assert.ok(report.limitations.length > 0);
});
