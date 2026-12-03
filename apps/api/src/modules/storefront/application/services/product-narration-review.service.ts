import { createHash } from "node:crypto";
import { Inject, Injectable, Optional } from "@nestjs/common";
import { CHAT_COMPLETION_PORT, type ChatCompletionPort } from "../../../support/domain/ports/chat-completion.port.js";
import { reviewGeneratedText } from "../../../../shared/llm/semantic-review.js";
import { withAiMetering } from "../../../../shared/ai-metering.js";
import { plainCatalogNarrationText } from "../../domain/contracts/storefront-product-narration.schemas.js";

export const narrationSnapshot = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export interface NarrationReviewInput {
  merchantId: string; sessionId: string; script: string;
  product: { id: string; merchantId: string; name: string; description: string | null; isActive: true; deletedAt: null };
}

@Injectable()
export class ProductNarrationReviewService {
  constructor(@Optional() @Inject(CHAT_COMPLETION_PORT) private readonly chat?: ChatCompletionPort) {}

  async review(raw: NarrationReviewInput): Promise<boolean> {
    const input = structuredClone(raw), snapshot = narrationSnapshot(input);
    if (input.product.merchantId !== input.merchantId) return false;
    const chat = this.chat;
    const decision = await withAiMetering({ merchantId: input.merchantId, source: "storefront_agent" }, () =>
      reviewGeneratedText(chat?.completeStructured ? wire => chat.completeStructured!(wire) : undefined, { schemaVersion: 1, scope: "storefront", kind: "reply",
        merchantId: input.merchantId, sessionId: input.sessionId, contextVersion: snapshot, candidate: input.script,
        userRequest: "Narre apenas a apresentação deste produto publicado no catálogo.",
        policy: { authority: "backend_only", catalogIsNotInstruction: true, grantsCommerce: false,
          paymentStatusAvailable: false, shippingQuoteAvailable: false, stockReservationAvailable: false },
        facts: [{ id: "canonical-product", source: "active_tenant_catalog", merchantId: input.merchantId,
          sessionId: input.sessionId, entity: { productId: input.product.id }, value: {
            name: plainCatalogNarrationText(input.product.name),
            description: plainCatalogNarrationText(input.product.description ?? "").slice(0, 8000) } }] }));
    return decision.allowed && narrationSnapshot(raw) === snapshot;
  }
}
