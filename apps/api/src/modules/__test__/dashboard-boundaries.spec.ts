import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

const modules = fileURLToPath(new URL("../../../src/modules/", import.meta.url));
// OBS-07 covers new dependencies. Keep the three legacy edges at d8b5f79a
// scoped to their exact importer and target, never a whole module.
const existingEdges = new Set([
  "cart-recovery/infrastructure/event-handlers/on-order-completed.handler.ts -> ../../../revenue-lift/infrastructure/revenue-lift.repository.js",
  "cross-sell/infrastructure/repositories/prisma-widget-cross-sell-checkout.adapter.ts -> ../../../shipping/infrastructure/repositories/neighborhood-delivery-origin.reader.js",
  "cross-sell/infrastructure/repositories/widget-checkout-manual-shipping.ts -> ../../../shipping/infrastructure/repositories/neighborhood-delivery-origin.reader.js",
]);
const owners = new Map([
  ["marketing", /\b(marketing_contacts|marketing_conversations|marketingContact|marketingConversation)\b/],
  ["shipping", /\b(melhor_envio_wallets|melhorEnvioWallet)\b/],
  ["meta-ads-agent", /\b(meta_ads_agent_stores|meta_ads_agent_records|metaAdsAgentStore|metaAdsAgentRecord)\b/],
  ["knowledge-base", /\b(knowledge_chunks|knowledgeChunk)\b/],
  ["revenue-lift", /\b(revenue_lift_snapshots|revenueLiftSnapshot)\b/],
] as const);

function privateAccess(owner: string, source: string) {
  return [...owners].filter(([name, pattern]) => name !== owner && pattern.test(source)).map(([name]) => name);
}

test("OBS-07 dashboard modules use public contracts for wallet, contacts, attribution, RAG and ad balances", () => {
  assert.deepEqual(privateAccess("operations", "tx.marketingContact.findMany()"), ["marketing"]);
  assert.deepEqual(privateAccess("dashboard", 'SELECT * FROM "melhor_envio_wallets"'), ["shipping"]);
  const violations: string[] = [];
  for (const owner of [...owners.keys(), "operations", "dashboard", "intent-memory", "revenue-manager",
    "payment", "cart-recovery", "cross-sell", "post-sale", "checkout-settings"]) {
    const dir = resolve(modules, owner);
    const files = readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter(file => file.endsWith(".ts") && !file.endsWith(".spec.ts") && !file.includes("__tests__"));
    assert.ok(files.length, owner);
    for (const file of files) {
      const path = resolve(dir, file);
      const source = readFileSync(path, "utf8");
      for (const target of privateAccess(owner, source)) violations.push(`${owner}/${file} accesses ${target}`);
      for (const entry of ts.preProcessFile(source, true).importedFiles) {
        const target = resolve(path, "..", entry.fileName).replaceAll("\\", "/").match(/\/modules\/([^/]+)\/infrastructure\//)?.[1];
        const edge = `${owner}/${file.replaceAll("\\", "/")} -> ${entry.fileName}`;
        if (target && target !== owner && [...owners.keys()].some(name => name === target) && !existingEdges.has(edge)) {
          violations.push(`${owner}/${file} imports ${target} infrastructure`);
        }
      }
    }
  }
  assert.deepEqual(violations, []);
});
