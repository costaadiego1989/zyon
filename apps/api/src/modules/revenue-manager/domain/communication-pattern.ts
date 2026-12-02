import { z } from "zod";

export const COMMUNICATION_PATTERNS = ["shipping_clarity", "payment_guidance", "concise_next_step"] as const;
export const communicationPatternSchema = z.enum(COMMUNICATION_PATTERNS).nullable();
export type CommunicationPattern = typeof COMMUNICATION_PATTERNS[number];
