import test from "node:test";
import assert from "node:assert/strict";
import { DnsWebhookTargetPolicy } from "./infrastructure/dns-webhook-target-policy.js";
test("ZQA22 malformed webhook fails before delivery", async () => {
  await assert.rejects(new DnsWebhookTargetPolicy().assertAllowed("invalid"), /invalid_webhook_url/);
});
