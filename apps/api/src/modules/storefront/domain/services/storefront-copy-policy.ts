import { STOREFRONT_COPY_FALLBACK, copyMessageSchema, nudgePublicOutputSchema, nudgeOfferSuffix } from "../contracts/storefront-copy.schemas.js";

export function idleFallback(stage?: "cart" | "browsing"): string {
  return stage === "cart" ? "Posso ajudar você a revisar a compra?" : STOREFRONT_COPY_FALLBACK;
}

export function safeCopyFallback(value: unknown): string {
  const parsed = nudgePublicOutputSchema.safeParse({ message: value });
  // Select an owned template by exact identity. Never grade arbitrary fallback
  // prose supplied by a browser, a model or an experiment.
  const templates = [STOREFRONT_COPY_FALLBACK, "Olá!", "Vamos escolher?", "Vamos escolher juntos?",
    "Aqui estão nossas ofertas:", "Encontrei esses produtos para você:"];
  return parsed.success && templates.includes(parsed.data.message) ? parsed.data.message : STOREFRONT_COPY_FALLBACK;
}

export function neutralGeneratedCopy(value: unknown, maxWords?: number): string | undefined {
  const parsed = copyMessageSchema.safeParse(value);
  if (!parsed.success) return undefined;
  if (maxWords && parsed.data.split(/\s+/u).length > maxWords) return undefined;
  return parsed.data;
}

export function validNudgePortMessage(value: unknown, offers: readonly string[], reviewed?: { message: string; reviewId: string }): string | undefined {
  const parsed = nudgePublicOutputSchema.safeParse({ message: value });
  if (!parsed.success || !reviewed?.reviewId || !neutralGeneratedCopy(reviewed.message, 18)) return undefined;
  const message = parsed.data.message;
  if (message === reviewed.message) return message;
  // Exact suffix matching is structural validation of our renderer, not semantic intent routing.
  for (const offer of offers) {
    const suffix = nudgeOfferSuffix(offer);
    if (message === reviewed.message + suffix) return message;
  }
  return undefined;
}

