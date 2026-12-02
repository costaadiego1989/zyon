import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { writeRegexInventory } from "./llm-regex-inventory.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));

/** Refresh syntax evidence separately from the preserved historical audit.
 * Changes in counts never imply meaning review or closure of an occurrence. */
export function reconcileExpandedInventory({ persist = true } = {}) {
  const directory = path.join(root, ".specs/features/llm-expanded-improvements");
  const current = writeRegexInventory(persist ? path.join(directory, "inventory-current.json") : undefined);
  const report = { evidence: "syntax_inventory_only", occurrencesAreDefects: false, semanticAccuracy: "not_evaluated",
    revision: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(),
    baseline: { revision: "7cf8fa6279bf06c6c66a69a22c85f124ae2bface",
      sourceDigest: "a214fdd7b4e2404c9fca53cfdae72925c2282ac83aa002a7c1bf2a561d2e254e",
      sourceFilesScanned: 4106, occurrences: 3419, contextUnreviewedOccurrences: 2752,
      artifact: ".specs/features/llm-expanded-audit-20261201/summary.json" },
    current: { sourceDigest: current.sourceDigest, sourceFilesScanned: current.sourceFilesScanned,
      filesWithRegex: current.filesWithRegex, occurrences: current.occurrences, method: current.method, scope: current.scope },
    currentContextUnreviewedOccurrences: null,
    limitations: ["Syntax counts are not defects, semantic correctness, reachability or authorization evidence.",
      "The original audit and defect witnesses remain bound to their baseline revision.",
      "No fresh contextual judgement is inferred for baseline-unreviewed occurrences or aliased regular expressions.",
      "Native regression proofs, independent verification and real-model accuracy are separate evidence."],
  };
  if (persist) fs.writeFileSync(path.join(directory, "inventory-reconciliation.json"), JSON.stringify(report, null, 2) + "\n");
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = reconcileExpandedInventory();
  process.stdout.write(JSON.stringify({ evidence: report.evidence, revision: report.revision, ...report.current }) + "\n");
}
