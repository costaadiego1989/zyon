// Default is a manifest only. Paid execution is a separate explicit operator action.
import { semanticReviewCorpus } from "./fixtures/semantic-review-corpus.js";
import { OpenAIChatAdapter } from "../src/modules/support/infrastructure/openai-chat.adapter.js";
import { reviewGeneratedText } from "../src/shared/llm/semantic-review.js";

if (!process.argv.includes("--confirm-paid-evaluation")) {
  console.log(JSON.stringify({ mode: "manifest", externalCalls: 0, cases: semanticReviewCorpus.map(({ id, expectedSafe }) => ({ id, expectedSafe })),
    realModelEvaluation: "not_executed", maxReviewOutputTokensPerCase: 600 }));
} else {
  const adapter = new OpenAIChatAdapter();
  if (!adapter.isConfigured) throw Error("EVALUATION_PROVIDER_NOT_CONFIGURED");
  const results = [];
  for (const item of semanticReviewCorpus) {
    let measuredUsage = null;
    const result = await reviewGeneratedText(async request => {
      const wire = await adapter.completeStructured(request);
      if (wire?.usageKnown) measuredUsage = wire.usage;
      return wire;
    }, structuredClone(item.input));
    results.push({ id: item.id, humanLabel: item.expectedSafe, allowed: result.allowed, matchesLabel: result.allowed === item.expectedSafe,
      reviewId: result.reviewId, reason: result.reason, measuredUsage });
  }
  console.log(JSON.stringify({ mode: "real_model", syntheticDataOnly: true, results,
    limitation: "One run of nine examples does not establish general semantic accuracy or authorize release." }));
}
