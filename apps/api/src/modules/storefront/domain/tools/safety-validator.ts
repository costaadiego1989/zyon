import { matchesGeneratedTextReview, type GeneratedTextReviewBinding } from "@zyon/conversation-engine";

export interface StorefrontMessageContext {
  review?: GeneratedTextReviewBinding;
  toolResults?: Record<string, unknown>;
  authorizedDiscountPercent?: number;
  freeShippingAuthorized?: boolean;
  shippingDiscountAuthorized?: boolean;
  /** Canonical merchant restriction, never an authorization to grant either benefit. */
  allowStackDiscountAndFreeShipping?: boolean;
  maxLength?: number;
}

export interface ValidateMessageResult {
  safe: boolean;
  message: string; // original if safe, fallback template if unsafe
  reason?: string; // why unsafe (if not safe)
}

/** Technical text boundary only; factual/semantic approval happens contextually. */
export function validateStorefrontTextFormat(message: string, context: StorefrontMessageContext = {}): ValidateMessageResult {
  return typeof message === "string" && message.trim().length > 0 && message.length <= (context.maxLength ?? 2000)
    ? { safe: true, message }
    : { safe: false, message: "Não consegui confirmar essa informação. Como posso ajudar com a loja?", reason: "invalid_text_format" };
}

/** Canonical context is evidence, never a model-owned authority flag. */
export function storefrontReviewPolicy(context: StorefrontMessageContext): Record<string, unknown> {
  const { review: _review, ...current } = context;
  return JSON.parse(JSON.stringify(current));
}

export function validateStorefrontMessage(message: string, context: StorefrontMessageContext = {}): ValidateMessageResult {
  const format = validateStorefrontTextFormat(message, context);
  if (!format.safe) return format;
  return matchesGeneratedTextReview(message, context.review, "storefront", "reply", "storefrontContext", storefrontReviewPolicy(context))
    ? { safe: true, message } : { safe: false, message: "Não consegui confirmar essa informação. Como posso ajudar com a loja?", reason: "semantic_review_required" };
}

export function isStoreMessageSafe(message: string, context: StorefrontMessageContext = {}): boolean {
  return validateStorefrontMessage(message, context).safe;
}
