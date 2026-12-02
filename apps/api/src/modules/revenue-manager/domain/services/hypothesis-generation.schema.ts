import { z } from "zod";
import { communicationPatternSchema } from "../communication-pattern.js";
const variant = z.strictObject({ name: z.string().trim().min(1).max(150), system_prompt: z.string().trim().min(1).max(24000),
  weight: z.number().int().min(1).max(99), is_control: z.boolean() });
export const hypothesisGenerationSchema = z.strictObject({
  communication_pattern: communicationPatternSchema.optional(),
  hypothesis_text: z.string().trim().min(1).max(2000), reasoning: z.string().trim().min(1).max(8000), expected_lift_percent: z.number().min(0).max(200),
  template: z.strictObject({ name: z.string().trim().min(1).max(150), description: z.string().max(8000), variant_a: variant, variant_b: variant }),
  strategy_plan: z.json().optional(),
});
export const hypothesisGenerationWireSchema = z.strictObject({ schemaVersion: z.literal(1), hypothesis: hypothesisGenerationSchema });
export const hypothesisGenerationJsonSchema = z.toJSONSchema(hypothesisGenerationWireSchema, { target: "draft-7" });
