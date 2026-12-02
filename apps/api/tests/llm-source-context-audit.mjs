import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { writeRegexInventory } from "./llm-regex-inventory.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const ts = createRequire(import.meta.url)("typescript");
const excluded = new Set(["node_modules", "dist", "build", "coverage", ".next", "__tests__", "tests", "e2e"]);

/** Bounded static references only: aliases, external imports and deployed
 * configuration are explicitly outside this source trace. */
function gatewayReferences() {
  const references = [];
  function walk(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory() && !excluded.has(entry.name)) walk(file);
      else if (entry.isFile() && /\.(?:ts|tsx|js|mjs)$/.test(entry.name) && !/(?:\.spec\.|\.test\.|-spec\.|\.d\.ts$)/.test(entry.name)) {
        const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
        function visit(node) {
          if (ts.isPropertyAccessExpression(node) && node.name.text === "routeAndCall"
            || ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression) && node.argumentExpression.text === "routeAndCall") {
            references.push({ file: path.relative(root, file).replaceAll("\\", "/"), line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1 });
          }
          ts.forEachChild(node, visit);
        }
        visit(source);
      }
    }
  }
  walk(path.join(root, "apps/api/src"));
  return references;
}

/** Completed-feature evidence is immutable unless a caller explicitly opts in. */
export function writeSourceContextAudit({ persist = false } = {}) {
  const directory = path.join(root, ".specs/features/llm-source-context-continuation");
  const current = writeRegexInventory(persist ? path.join(directory, "inventory-current.json") : undefined);
  const references = gatewayReferences();
  const report = { evidence: "bounded_source_and_native_tests", semanticAccuracy: "not_evaluated",
    revision: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
    baseline: "a7f7558d3651e0eeae33299ad263e0b0717c5656", currentContextUnreviewedOccurrences: null,
    inventory: { sourceDigest: current.sourceDigest, sourceFilesScanned: current.sourceFilesScanned, occurrences: current.occurrences,
      occurrencesAreDefects: false, scope: current.scope },
    gateway: { definition: "apps/api/src/modules/storefront/infrastructure/ai/ai-gateway.service.ts",
      registration: "apps/api/src/modules/storefront/storefront.module.ts", staticMethodReferences: references,
      productionUsage: "not_established", aliasAndExternalDispatchResolved: false },
    correctedConsumers: [
      { id: "SRC-01", path: "checkoutPaymentFailureSignal", evidence: "native_failed_transition_and_notification_then_reload" },
      { id: "SRC-05", path: "WhatsAppPostCartOfferService.decorate", evidence: "human_labelled_structured_selection_and_contextual_review" },
      { id: "SRC-09", path: "aacp_generate_message", evidence: "actual_in_memory_mcp_protocol_and_authorization" },
    ],
    templateTrace: { registeredMcpTool: "neutral_native_guidance", canonicalCheckout: "actual_consumer_native_field_override_test",
      genericLibraryTemplates: "not_universally_audited", deployedReachability: "not_checked" },
    limits: ["Syntax counts and direct AST references do not prove semantic correctness or deployed reachability.",
      "Native controlled tests, human-labelled provider verdicts and actual model accuracy are separate evidence.",
      "Previous feature artifacts remain bound to their own revisions; remaining unreviewed occurrences are not silently classified.",
      "No paid provider request, real customer message, remote database mutation, push or deployment was performed."],
  };
  if (persist) fs.writeFileSync(path.join(directory, "audit.json"), JSON.stringify(report, null, 2) + "\n");
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = writeSourceContextAudit();
  process.stdout.write(JSON.stringify({ revision: report.revision, evidence: report.evidence, ...report.inventory }) + "\n");
}
