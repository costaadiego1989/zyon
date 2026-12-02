import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const ts = createRequire(import.meta.url)("typescript");
export const objectionArchivePaths = [
  ".specs/features/llm-native-fallback-context/audit.json", ".specs/features/llm-native-fallback-context/proofs.md",
  ".specs/features/llm-native-fallback-context/verification.md", ".specs/features/llm-source-context-continuation/audit.json",
  ".specs/features/llm-source-context-continuation/inventory-current.json",
];
export function objectionArchiveBytes() {
  return objectionArchivePaths.map(file => fs.existsSync(path.join(root, file)) ? fs.readFileSync(path.join(root, file)) : null);
}
function syntax(file, text) {
  let regexLiterals = 0, testCalls = 0, lexicalClassifierCalls = 0;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  function visit(node) {
    if (node.kind === ts.SyntaxKind.RegularExpressionLiteral) regexLiterals++;
    if (ts.isCallExpression(node)) {
      const name = ts.isIdentifier(node.expression) ? node.expression.text
        : ts.isPropertyAccessExpression(node.expression) ? node.expression.name.text : undefined;
      if (name === "test") testCalls++;
      if (name === "classifyObjection") lexicalClassifierCalls++;
    }
    ts.forEachChild(node, visit);
  }
  visit(source); return { regexLiterals, testCalls, lexicalClassifierCalls };
}
export function reviewedObjectionAudit({ persist = false } = {}) {
  const baseline = "9cb9f256";
  const current = file => fs.readFileSync(path.join(root, file), "utf8");
  const previous = file => { try { return execFileSync("git", ["show", `${baseline}:${file}`], { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch { return null; } };
  const index = "packages/conversation-engine/src/index.ts", before = previous(index), after = current(index);
  const migrations = ["packages/conversation-engine/src/index.spec.ts", "packages/conversation-engine/src/langgraph/langgraph-agent.spec.ts",
    "apps/api/src/modules/checkout/infrastructure/adapters/deterministic-conversation.adapter.spec.ts"].map(file => {
    const old = previous(file);
    return { file, before: old === null ? null : syntax(file, old).testCalls, after: syntax(file, current(file)).testCalls };
  });
  const tracedConsumers = [index, "packages/conversation-engine/src/langgraph/langgraph-agent.ts",
    "apps/api/src/modules/checkout/infrastructure/adapters/openai-conversation.adapter.ts",
    "apps/api/src/modules/checkout/infrastructure/adapters/langgraph-conversation.adapter.ts",
    "apps/api/src/modules/checkout/application/use-cases/send-chat-message.use-case.ts"];
  const report = { revision: execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim(), baseline,
    evidence: "controlled_native_and_typed_review_contracts", semanticAccuracy: "not_evaluated", currentUnreviewedContext: null,
    source: { file: index, digest: createHash("sha256").update(after).digest("hex"), previousRegexLiterals: before === null ? null : syntax(index, before).regexLiterals,
      currentRegexLiterals: syntax(index, after).regexLiterals, syntaxCountsAreDefects: false },
    tracedConsumers: tracedConsumers.map(file => ({ file, lexicalClassifierCalls: syntax(file, current(file)).lexicalClassifierCalls })),
    classification: { source: "requested_completed_contextual_review", minimumConfidence: 0.9, nativeFallback: "unknown", additionalClassifierRequests: 0,
      grantsActions: false, receiptBound: true }, migrations,
    archives: objectionArchiveBytes().map((bytes, index) => ({ file: objectionArchivePaths[index], digest: bytes === null ? null : createHash("sha256").update(bytes).digest("hex") })),
    limits: ["Syntax and direct AST references do not establish all semantic consumers, aliases or deployed runtime behavior.",
      "Human-labelled transport doubles prove current enforcement, not model accuracy; legacy live suites were not run.",
      "Unavailable baseline git objects in shallow CI are reported as null, never as reviewed coverage.",
      "Remaining free-text heuristics beyond this traced objection path are not silently classified.",
      "No paid provider, remote DB mutation, real buyer message, push or deploy."],
  };
  if (persist) {
    const folder = path.join(root, ".specs/features/llm-reviewed-objection-context"); fs.mkdirSync(folder, { recursive: true });
    // Revision-bound evidence is immutable. Later regressions receive the fresh
    // in-memory report without rewriting a completed feature's archive.
    const target=path.join(folder,'audit.json');
    if(!fs.existsSync(target))fs.writeFileSync(target,JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  }
  return report;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = reviewedObjectionAudit({ persist: true });
  process.stdout.write(JSON.stringify({ revision: report.revision, ...report.source, semanticAccuracy: report.semanticAccuracy }) + "\n");
}
