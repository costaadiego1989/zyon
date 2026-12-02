import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const ts = createRequire(path.join(root, "package.json"))("typescript");
const excluded = new Set(["node_modules", "dist", "build", "coverage", ".next", "__tests__", "__test__", "tests", "e2e"]);

/** Syntax inventory only. Purpose rules are explicitly reviewed metadata, not
 * an automatic judgement of the words in a regex or of model correctness. */
export function writeRegexInventory(outputPath) {
  const taxonomy = JSON.parse(fs.readFileSync(new URL("./llm-regex-purposes.json", import.meta.url), "utf8"));
  const files = [];
  function walk(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const target = path.join(directory, entry.name);
      if (entry.isDirectory() && !excluded.has(entry.name)) walk(target);
      else if (entry.isFile() && /\.(?:ts|tsx|js|mjs|mts|cts)$/.test(entry.name)
        && !/(?:\.spec\.|\.test\.|-spec\.|test-runner|\.d\.ts$)/.test(entry.name)) files.push(target);
    }
  }
  for (const group of ["apps", "packages"]) for (const entry of fs.readdirSync(path.join(root, group), { withFileTypes: true })) {
    const source = path.join(root, group, entry.name, "src");
    if (entry.isDirectory() && fs.existsSync(source)) walk(source);
  }
  const inventory = [], digest = createHash("sha256"), scanned = new Set();
  for (const file of files.sort()) {
    const relative = path.relative(root, file).replaceAll("\\", "/"), text = fs.readFileSync(file, "utf8");
    scanned.add(relative); digest.update(JSON.stringify([relative, text]));
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true), records = [];
    function visit(node) {
      const literal = node.kind === ts.SyntaxKind.RegularExpressionLiteral;
      const construction = (ts.isNewExpression(node) || ts.isCallExpression(node))
        && ["RegExp", "globalThis.RegExp"].includes(node.expression.getText(source));
      if (literal || construction) {
        let owner = node.parent;
        while (owner && !(ts.isFunctionDeclaration(owner) || ts.isMethodDeclaration(owner)
          || (ts.isVariableDeclaration(owner) && owner.initializer && (ts.isArrowFunction(owner.initializer) || ts.isFunctionExpression(owner.initializer))))) owner = owner.parent;
        const name = owner?.name?.getText(source) ?? null;
        const rule = taxonomy.rules.find(rule => rule.file === relative && (rule.owner === name || rule.owner === "*"));
        const location = source.getLineAndCharacterOfPosition(node.getStart(source));
        records.push({ line: location.line + 1, column: location.character + 1, kind: literal ? "literal" : "constructor",
          owner: name, expression: node.getText(source), purpose: rule?.purpose ?? "unclassified" });
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
    if (records.length) inventory.push({ file: relative, count: records.length, records });
  }
  const totals = {}, purposes = Object.fromEntries(Object.keys(taxonomy.categories).map(key => [key, 0]));
  for (const entry of inventory) {
    const module = entry.file.startsWith("apps/api/src/modules/") ? entry.file.split("/").slice(0, 5).join("/") : entry.file.split("/").slice(0, 3).join("/");
    totals[module] = (totals[module] ?? 0) + entry.count;
    for (const record of entry.records) purposes[record.purpose]++;
  }
  const result = { schemaVersion: 1, generatedAt: new Date().toISOString(), sourceDigest: digest.digest("hex"),
    method: "TypeScript AST: regex literals and direct RegExp/globalThis.RegExp calls or constructions",
    scope: { roots: ["apps/*/src", "packages/*/src"], excludes: [...excluded, "test files", "declarations"], generatedSourceIncluded: true,
      resolvesAliasedRegex: false }, sourceFilesScanned: files.length, filesWithRegex: inventory.length,
    occurrences: inventory.reduce((sum, entry) => sum + entry.count, 0), occurrencesAreDefects: taxonomy.occurrencesAreDefects,
    categories: taxonomy.categories, purposeCounts: purposes,
    reviewedBoundaries: taxonomy.boundaries.map(boundary => ({ ...boundary, sourcePresent: scanned.has(boundary.file) })),
    totals: Object.fromEntries(Object.entries(totals).sort((a, b) => b[1] - a[1])), files: inventory };
  if (outputPath) {
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify(result, null, 2) + "\n");
  }
  return result;
}
