import type { StructuredCompletion } from "../../../../shared/llm/semantic-review.js";

/** Explicit human-labelled selections/verdicts. Never grade meaning by words. */
export function targetContextFixture(quotes: string[], verdict: "ALLOW" | "REJECT", options: {
  observe?: (request: any) => void; generationPatch?: Record<string, unknown>; reviewPatch?: Record<string, unknown>;
  selection?: unknown;
} = {}): StructuredCompletion {
  const wire = (content: unknown) => ({ content: JSON.stringify(content), finishReason: "stop", usageKnown: true,
    usage: { promptTokens: 4, completionTokens: 4, totalTokens: 8 } });
  return async request => {
    options.observe?.(request);
    const payload = JSON.parse(request.messages[1]!.content!);
    if (request.purpose === "semantic_review") return { ...wire({ schemaVersion: 1, reviewId: payload.reviewId,
      verdict, confidence: 1, reason: verdict === "ALLOW" ? "SUPPORTED" : "UNSUPPORTED_CLAIM", claims: [] }), ...options.reviewPatch } as any;
    const sources = payload.quotedFacts as Array<{ id: string; value: { text: string } }>;
    const selection = options.selection ?? { facts: quotes.map(text => ({ sourceId:
      sources.find(source => source.value.text.includes(text))?.id ?? "unknown-source", text })) };
    return { ...wire(selection), ...options.generationPatch } as any;
  };
}
