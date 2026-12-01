import { z } from "zod";

/** Only these projected draft fields are consumed. Model approval, identity
 * or revision fields are discarded; the existing lifecycle owns them. */
export const recoveryGenerationSchema = z.object({
  schemaVersion: z.literal(1),
  email: z.object({ subject: z.string().trim().min(1).max(150), body: z.string().trim().min(1).max(900) }),
  whatsapp: z.object({ body: z.string().trim().min(1).max(700) }),
});
