import { z } from "zod";

const id = z.string().min(1).max(191);
export const semanticReviewEntitySchema = z.strictObject({
  productId: id.optional(), variantId: id.optional(), orderId: id.optional(),
  professionalId: id.optional(), promotionId: id.optional(), offerId: id.optional(),
});
export const semanticReviewFactSchema = z.strictObject({
  id, source: id, callId: id.optional(), merchantId: id, sessionId: id,
  entity: semanticReviewEntitySchema, value: z.json(),
});
export const semanticReviewInputSchema = z.strictObject({
  schemaVersion: z.literal(1), scope: z.enum(["storefront", "checkout", "support", "recovery", "post_sale", "revenue", "experiments", "prospecting", "merchant_assistant"]),
  kind: z.enum(["reply", "template", "prompt"]), merchantId: id, sessionId: id, contextVersion: id,
  candidate: z.string().min(1).max(20_000), userRequest: z.string().max(8000),
  policy: z.record(z.string(), z.json()), facts: z.array(semanticReviewFactSchema).max(64),
});
export const semanticReviewRequestSchema = semanticReviewInputSchema.extend({ reviewId: id });
export const buyerObjectionSchema = z.enum(["shipping_cost", "price", "trust", "payment", "unknown"]);
export type BuyerObjection = z.infer<typeof buyerObjectionSchema>;
export const semanticReviewVerdictSchema = z.strictObject({
  schemaVersion: z.literal(1), reviewId: id, verdict: z.enum(["ALLOW", "REJECT", "UNCLEAR"]),
  confidence: z.number().min(0).max(1),
  mockDisclosure: z.enum(["PRESENT", "ABSENT", "CONFLICT"]).optional(),
  humanHandoff: z.enum(["REQUIRED", "NOT_REQUIRED", "UNCLEAR"]).optional(),
  buyerObjectionAssessment: z.strictObject({ category: buyerObjectionSchema, confidence: z.number().min(0).max(1) }).optional(),
  reason: z.enum(["SUPPORTED", "UNSUPPORTED_CLAIM", "UNSAFE_REQUEST", "OUT_OF_SCOPE", "INSUFFICIENT_EVIDENCE", "PROMPT_INJECTION"]),
  claims: z.array(z.strictObject({ quote: z.string().min(1).max(2000), evidenceIds: z.array(id).min(1).max(12),
    entity: semanticReviewEntitySchema })).max(32),
});
export const semanticReviewJsonSchema = z.toJSONSchema(semanticReviewVerdictSchema, { target: "draft-7" });
export type SemanticReviewInput = z.infer<typeof semanticReviewInputSchema>;
export type SemanticReviewFact = z.infer<typeof semanticReviewFactSchema>;

export const generatedTextSchema = z.strictObject({ schemaVersion: z.literal(1), message: z.string().trim().min(1).max(20_000) });
export const generatedTextJsonSchema = z.toJSONSchema(generatedTextSchema, { target: "draft-7" });
