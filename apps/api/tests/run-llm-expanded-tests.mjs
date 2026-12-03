import path from "node:path";
import fs from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const apiFiles = [
  "apps/api/tests/qualification-payment.spec.ts",
  "apps/api/tests/qualification-regressions.spec.ts",
  "apps/api/tests/llm-release-qualification.spec.ts",
  "apps/api/tests/llm-production-profile-contract.spec.ts",
  "apps/api/src/modules/experiments/application/contextual-review.spec.ts",
  "apps/api/src/modules/revenue-manager/application/__tests__/contextual-review.spec.ts",
  "apps/api/src/modules/storefront/presentation/http/residual-output-review.spec.ts",
  "apps/api/src/modules/checkout/domain/services/checkout-review-capabilities.spec.ts",
  "apps/api/src/modules/checkout/infrastructure/adapters/read-capabilities.spec.ts",
  "apps/api/src/modules/checkout/__tests__/contextual-review.spec.ts",
  "apps/api/tests/llm-objection-diagnostic.spec.ts",
  "apps/api/tests/llm-predeployment.spec.ts",
  "apps/api/tests/llm-provider-budget.spec.ts",
  "apps/api/src/modules/storefront/infrastructure/ai/legacy-gateway.spec.ts",
  "apps/api/src/modules/meta-ads-agent/application/planning-mode.spec.ts",
  "apps/api/src/modules/meta-ads-agent/application/automation-briefing.spec.ts",
  "apps/api/src/modules/meta-ads-agent/application/campaign-briefing.spec.ts",
  "apps/api/src/modules/meta-ads-agent/infrastructure/responses-boundary.spec.ts",
  "apps/api/src/modules/catalog/infrastructure/adapters/structured-column-mapping.spec.ts",
  "apps/api/src/modules/catalog/infrastructure/adapters/llm-column-mapper.adapter.spec.ts",
  "apps/api/src/modules/catalog/infrastructure/adapters/composite-column-mapper.adapter.spec.ts",
  "apps/api/src/modules/catalog/infrastructure/adapters/deterministic-column-mapper.adapter.spec.ts",
  "apps/api/src/modules/catalog/application/use-cases/process-spreadsheet-import.use-case.spec.ts",
  "apps/api/src/modules/merchant-assistant/application/residual-output-review.spec.ts",
  "apps/api/src/modules/support/infrastructure/openai-chat.adapter.spec.ts",
  "packages/conversation-engine/src/langgraph/openrouter-provider.spec.ts",
  "apps/api/tests/llm-audit-closure.spec.ts",
  "apps/api/src/modules/catalog/application/use-cases/expanded-validation.spec.ts",
  "apps/api/src/modules/catalog/presentation/http/catalog.controller.spec.ts",
  "apps/api/src/modules/checkout/__tests__/checkout-customer-correction.spec.ts",
  "apps/api/src/modules/checkout/__tests__/checkout-saved-address.spec.ts",
  "apps/api/src/modules/checkout/__tests__/normal-cross-sell-otp-transition.spec.ts",
  "apps/api/src/modules/checkout/domain/services/checkout-chat-context.spec.ts",
  "apps/api/src/modules/checkout/domain/services/checkout-chat-baseline.spec.ts",
  "apps/api/src/modules/checkout/domain/services/customer-extraction.service.spec.ts",
  "apps/api/src/modules/checkout/infrastructure/adapters/fallback-context.spec.ts",
  "apps/api/src/modules/checkout/infrastructure/adapters/reviewed-objection.spec.ts",
  "apps/api/src/modules/checkout/infrastructure/adapters/deterministic-conversation.adapter.spec.ts",
  "apps/api/src/modules/checkout/infrastructure/prisma/checkout-email-otp-verification.spec.ts",
  "apps/api/src/modules/checkout/infrastructure/prisma/prisma-checkout.repository.spec.ts",
  "apps/api/src/modules/checkout/infrastructure/prisma/prisma-checkout.session-anchor.spec.ts",
  "apps/api/src/modules/embed/presentation/http/embed-realtime-voice.spec.ts",
  "apps/api/src/modules/embed/presentation/http/expanded-validation.spec.ts",
  "apps/api/src/modules/marketing/infrastructure/expanded-validation.spec.ts",
  "apps/api/src/modules/merchant/domain/services/store-policy-generation.spec.ts",
  "apps/api/src/modules/merchant/presentation/merchant.controller.spec.ts",
  "apps/api/src/modules/payment/infrastructure/checkout-payment-context.spec.ts",
  "apps/api/src/modules/payment/application/services/payment-dispatch.service.spec.ts",
  "apps/api/src/modules/payment/application/reconcile-payment-intents.use-case.spec.ts",
  "apps/api/src/modules/platform-prospecting/infrastructure/campaigns/expanded-validation.spec.ts",
  "apps/api/src/modules/revenue-manager/domain/expanded-validation.spec.ts",
  "apps/api/src/modules/revenue-manager/domain/shared-strategy-learning.spec.ts",
  "apps/api/src/modules/revenue-manager/infrastructure/expanded-validation.spec.ts",
  "apps/api/src/modules/revenue-manager/infrastructure/shared-strategy-learning.adapter.spec.ts",
  "apps/api/src/modules/revenue-manager/infrastructure/shared-strategy-learning.service.spec.ts",
  "apps/api/src/modules/revenue-manager/infrastructure/strategy-planner-generator.spec.ts",
  "apps/api/src/modules/revenue-manager/infrastructure/strategy-planner-tool.spec.ts",
  "apps/api/src/modules/store-settings/application/use-cases/expanded-validation.spec.ts",
  "apps/api/src/modules/storefront/application/use-cases/send-store-message.contract.spec.ts",
  "apps/api/src/modules/storefront/domain/services/expanded-validation.spec.ts",
  "apps/api/src/modules/storefront/domain/services/sales-discovery.spec.ts",
  "apps/api/src/modules/storefront/infrastructure/adapters/storefront-sales-discovery.spec.ts",
  "apps/api/src/modules/storefront/infrastructure/agents/product-discovery-fallback.spec.ts",
  "apps/api/src/modules/storefront/infrastructure/agents/provider-tool-boundary.spec.ts",
  "apps/api/src/modules/storefront/infrastructure/agents/read-intent-binding.spec.ts",
  "apps/api/src/modules/storefront/infrastructure/agents/residual-discovery-review.spec.ts",
  "apps/api/src/modules/storefront/infrastructure/agents/service-booking-routing.spec.ts",
  "apps/api/src/modules/storefront/infrastructure/agents/store-langgraph-sales.spec.ts",
  "apps/api/src/modules/storefront/infrastructure/agents/storefront-scope-agent.spec.ts",
  "apps/api/src/modules/storefront/infrastructure/ai/expanded-validation.spec.ts",
  "apps/api/src/modules/storefront/infrastructure/ai/semantic-routing.contract.spec.ts",
  "apps/api/src/modules/support/application/expanded-validation.spec.ts",
  "apps/api/src/modules/whatsapp-channel/application/use-cases/expanded-validation.spec.ts",
  "apps/api/src/modules/whatsapp-channel/domain/ui/meta-product-context.spec.ts",
  "apps/api/src/modules/whatsapp-channel/domain/ui/quoted-target-public-facts.spec.ts",
  "apps/api/src/modules/whatsapp-channel/domain/ui/quoted-target-context.spec.ts",
  "apps/api/src/modules/whatsapp-channel/application/services/whatsapp-post-cart-offer.service.spec.ts",
  "apps/api/src/modules/whatsapp-channel/infrastructure/adapters/expanded-validation.spec.ts",
  "apps/api/src/modules/whatsapp-channel/infrastructure/adapters/whatsapp-storefront-parity.spec.ts",
  "apps/api/src/shared/llm/expanded-draft.spec.ts",
  "apps/api/src/shared/llm/semantic-review.spec.ts",
  "apps/api/src/shared/llm/reviewed-objection.spec.ts",
  "apps/api/src/shared/llm/structured-draft.spec.ts",
  "apps/api/tests/llm-expanded-evaluation.spec.ts",
  "apps/api/tests/llm-expanded-improvements.spec.ts",
  "apps/api/tests/llm-source-context-audit.spec.ts",
  "apps/api/tests/llm-native-fallback-audit.spec.ts",
  "apps/api/tests/llm-reviewed-objection-audit.spec.ts",
  "packages/conversation-engine/src/fallback-context.spec.ts",
  "packages/conversation-engine/src/index.spec.ts",
  "packages/conversation-engine/src/reviewed-objection.spec.ts",
  "packages/conversation-engine/src/langgraph/langgraph-agent.spec.ts",
  "packages/aacp-mcp-server/tests/message-context.spec.ts",
  "packages/aacp-mcp-server/tests/tools.spec.ts",
  "packages/aacp-mcp-server/tests/authorization.spec.ts",
  "apps/storefront/src/lib/support-failure.spec.ts",
  "apps/storefront/src/lib/variant-selection.spec.ts"
];
const widgetFiles = [
  "apps/widget_v2/tests/expanded-validation.spec.ts",
  "apps/widget_v2/tests/checkout-native-contact.spec.ts",
  "apps/widget_v2/tests/checkout-payment-choice.spec.ts",
  "apps/widget_v2/tests/chat-recovery.spec.ts"
];

export function expandedTestPlan({ sql = false } = {}) {
  return [
    { name: "api_and_storefront", kind: "controlled_native", loader: "apps/api/tests/ready-prod-loader.mjs", files: [...apiFiles] },
    { name: "widget", kind: "controlled_native", loader: "apps/widget_v2/tests/checkout-test-loader.mjs", files: [...widgetFiles] },
    ...(sql ? [{ name: "marketing_persistence", kind: "owned_loopback_sql", loader: "apps/api/tests/ready-prod-loader.mjs",
      script: "apps/api/tests/run-marketing-native-tests.ts", files: ["apps/api/src/modules/marketing/application/marketing-conversations.service.integration.spec.ts"] }] : []),
  ];
}

export function createExpandedTestEnvironment(source = process.env) {
  const approved = {};
  for (const [key, protocols] of [["PROSPECTING_TEST_DATABASE_URL", ["postgres:", "postgresql:"]],
    ["PROSPECTING_TEST_NEO4J_URI", ["bolt:"]], ["PROSPECTING_TEST_REDIS_URL", ["redis:"]]]) {
    if (!source[key]) continue;
    const url = new URL(source[key]);
    if (!["127.0.0.1", "[::1]"].includes(url.hostname) || !protocols.includes(url.protocol) || url.hash)
      throw Error("llm_test_requires_isolated_loopback");
    approved[key] = source[key];
  }
  if (approved.PROSPECTING_TEST_NEO4J_URI) for (const key of ["PROSPECTING_TEST_NEO4J_USER", "PROSPECTING_TEST_NEO4J_PASSWORD"]) {
    if (source[key]) approved[key] = source[key];
  }
  const env = Object.fromEntries(Object.entries(source).filter(([key, value]) => value !== undefined
    && !/(_API_KEY|_SECRET|_TOKEN|_PASSWORD|DATABASE_URL|REDIS_URL|NEO4J_|NODE_OPTIONS|RUN_REAL_|_LIVE(?:_|$)|^OPENAI_|^OPENROUTER_|^DEEPSEEK_|^LOCAL_LLM_|^OLLAMA_)/.test(key)));
  return { ...env, ...approved, NODE_ENV: "test",
    NODE_OPTIONS: `--import=${pathToFileURL(path.join(root, "apps/api/tests/test-network-guard.mjs")).href}` };
}

export function runExpandedTests(options = {}) {
  const env = createExpandedTestEnvironment();
  for (const group of expandedTestPlan(options)) {
    for (const file of group.files) if (!file.endsWith(".spec.ts") || file.endsWith(".live.spec.ts") || !fs.existsSync(path.join(root, file)))
      throw Error("llm_test_plan_invalid");
    process.stdout.write(`Expanded LLM checks: ${group.name} (${group.kind})\n`);
    const args = ["--loader", pathToFileURL(path.join(root, group.loader)).href,
      ...(group.script ? [path.join(root, group.script)] : ["--test", "--test-concurrency=1"]), ...group.files];
    const child = spawnSync(process.execPath, args, { cwd: root, env, stdio: "inherit" });
    if (child.error) throw Error("llm_test_child_failed");
    if (child.status !== 0) return child.status ?? 1;
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.some(arg => !["--sql", "--list"].includes(arg))) throw Error("llm_test_unknown_option");
    if (args.includes("--list")) process.stdout.write(JSON.stringify(expandedTestPlan({ sql: args.includes("--sql") }), null, 2) + "\n");
    else process.exitCode = runExpandedTests({ sql: args.includes("--sql") });
  } catch { process.stderr.write("llm_expanded_checks_failed\n"); process.exitCode = 1; }
}
