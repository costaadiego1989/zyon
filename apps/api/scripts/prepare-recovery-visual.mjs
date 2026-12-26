// From apps/api: node --loader ./tests/ready-prod-loader.mjs scripts/prepare-recovery-visual.mjs revisions.json
// Input: array of { name, body, meta_body } for approved text templates.
// Print only review drafts. No provider traffic, credentials or buyer data.
import { readFileSync } from "node:fs";
import { prepareRecoveryWhatsApp } from "../src/modules/whatsapp-templates/domain/recovery-template-content.js";
import { visualReview } from "../src/modules/whatsapp-templates/domain/recovery-visual.js";
const rows = JSON.parse(readFileSync(process.argv[2], "utf8"));
const unique = new Map();
for (const row of rows) {
  const prepared = prepareRecoveryWhatsApp(row.body);
  if (prepared.metaBody !== row.meta_body || !row.body.includes("{{link}}")) throw new Error("recovery_text_mismatch");
  const model = visualReview(row.name, prepared.metaBody, prepared.sampleVariables, row.headerHandle ?? "SUBSTITUIR_PELO_HANDLE_DA_AMOSTRA");
  unique.set(model.name, model);
}
console.log(JSON.stringify([...unique.values()], null, 2));
