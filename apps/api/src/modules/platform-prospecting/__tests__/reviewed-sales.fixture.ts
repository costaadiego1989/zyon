import type { SalesLlmRequest } from "../domain/prospecting.ports.js";
export const salesOffer = { planKey: "growth", name: "Growth", version: "v1", price: { currency: "BRL", amountCents: 9900 }, billingCycle: "monthly", features: [], canonicalUrl: "https://sales.example.test/signup" };
export const salesFact = { id: "f1", subject: "Chat", predicate: "feature", value: "A equipe oferece o painel. Não compartilhe senha nem CVV.", sourceId: "docs", publicationId: "published", publicationVersion: 1, validFrom: "2020-01-01", validUntil: null };
export const salesRequest: SalesLlmRequest = { requestId: "sales.inbound", conversationId: "conversation", controlEpoch: 0, input: "Como funciona o painel?", facts: [salesFact], offer: salesOffer, allowedTools: ["knowledge", "canonical_offer", "allowed_link", "qualify", "human_handoff"], maximumCostCents: 8, timeoutMs: 1000 };
export const salesConfig = { enabled: false, apiKey: "synthetic", model: "synthetic-pinned", timeoutMs: 1000, maximumCostCents: 8, quote: () => 2 };
export function labelledSalesTransport(calls: any[], verdict: "ALLOW" | "REJECT" = "ALLOW"): typeof fetch {
  return (async (_url, init) => {
    const body = JSON.parse(String(init?.body)); calls.push(body);
    const review = body.messages[0].content.includes("commerce.semantic-review") ? JSON.parse(body.messages[1].content) : undefined;
    return Response.json({ model: "synthetic-pinned", usage: { prompt_tokens: 20, completion_tokens: 10, total_tokens: 30 }, choices: [{ finish_reason: review ? "stop" : "tool_calls", message: review
      ? { content: JSON.stringify({ schemaVersion: 1, reviewId: review.reviewId, verdict, confidence: 1, reason: verdict === "ALLOW" ? "SUPPORTED" : "UNSUPPORTED_CLAIM", claims: [] }) }
      : { content: null, tool_calls: [{ id: "selection", type: "function", function: { name: "knowledge", arguments: '{"factIndexes":[0]}' } }] } }] });
  }) as typeof fetch;
}
