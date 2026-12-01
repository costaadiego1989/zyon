import type { SemanticReviewFact } from "@zyon/contracts";
import type { ToolResult } from "../../domain/tools/types.js";

export interface ReviewToolCall { callId: string; name: string; args: Record<string, unknown>; result: ToolResult }

/** Only validated public tool projections enter here, never repository rows. */
export function storefrontReviewFacts(scope: { merchantId: string; sessionId: string }, calls: ReviewToolCall[]): SemanticReviewFact[] {
  const facts: SemanticReviewFact[] = [];
  for (const call of calls) {
    if (!call.result.ok || call.name === "get_buyer_profile") continue;
    const add = (value: unknown, entity: SemanticReviewFact["entity"]) => {
      facts.push({ id: `tool:${call.callId}:${facts.length}`, source: call.name, callId: call.callId, ...scope, entity,
        value: JSON.parse(JSON.stringify(value)) });
    };
    const base: SemanticReviewFact["entity"] = {};
    for (const key of ["productId", "variantId", "orderId"] as const) if (typeof call.args[key] === "string") base[key] = call.args[key];
    const visit = (raw: unknown, entity: SemanticReviewFact["entity"], kind?: string) => {
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) { add(raw, entity); return; }
      const value = { ...raw } as Record<string, unknown>;
      const own = { ...entity };
      if (typeof value.productId === "string") own.productId = value.productId;
      if (typeof value.variantId === "string") own.variantId = value.variantId;
      if (typeof value.orderId === "string") own.orderId = value.orderId;
      if (typeof value.id === "string" && kind === "product") own.productId = value.id;
      if (typeof value.id === "string" && kind === "variant") own.variantId = value.id;
      for (const key of ["products", "deals", "comparison", "items", "variants", "coupons", "promotions"] as const) {
        const children = value[key]; delete value[key];
        if (Array.isArray(children)) for (const child of children) visit(child, own,
          key === "variants" ? "variant" : ["products", "deals", "comparison"].includes(key) ? "product" : key);
      }
      if (value.product && typeof value.product === "object") { visit(value.product, own, "product"); delete value.product; }
      add(value, own);
    };
    visit(call.result.data, base);
  }
  return facts;
}
