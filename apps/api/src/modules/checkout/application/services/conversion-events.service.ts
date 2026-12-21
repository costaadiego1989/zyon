import { createHash } from "node:crypto";
import { Logger } from "@nestjs/common";
import type { PrismaClient } from "@prisma/client";
import { conversionChannels, conversionStrategies, conversionFeatures } from "@zyon/shared-types";
import { z } from "zod";

const identifier = z.string().regex(/^[a-zA-Z0-9:_-]{1,191}$/);
const amount = z.number().int().min(0).safe();
export const conversionMetadata = z.object({
  channel: z.enum(conversionChannels),
  strategy: z.enum(conversionStrategies),
  stage: z.enum(["cart", "identity", "shipping", "payment", "completed"]),
  features: z.array(z.enum(conversionFeatures)).max(8).optional(),
  feature: z.enum(conversionFeatures).optional(),
  offerId: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional(),
  variantId: identifier.optional(),
  quantity: amount.positive().optional(),
  unitPriceCents: amount.optional(),
  orderId: identifier.optional(),
  paidCents: amount.optional(),
});
type Name =
  | "conversion_started"
  | "conversion_exposed"
  | "conversion_accepted"
  | "conversion_declined"
  | "conversion_paid"
  | "conversion_attributed";
export type ConversionMetadata = z.infer<typeof conversionMetadata>;
export type ConversionScope = { merchantId: string; sessionId: string };
export class ConversionEventsService {
  private readonly logger = new Logger(ConversionEventsService.name);
  constructor(private readonly db: Pick<PrismaClient, "checkoutEvent">) {}
  async record(
    { merchantId, sessionId }: ConversionScope,
    eventName: Name,
    input: ConversionMetadata,
    occurredAt = new Date()
  ) {
    try {
      const metadata = conversionMetadata.parse(input);
      const key = [merchantId, sessionId, eventName, metadata.offerId, metadata.orderId];
      const id = "conversion_" + createHash("sha256").update(JSON.stringify(key)).digest("hex");
      await this.db.checkoutEvent.createMany({
        data: [{ id, merchantId, sessionId, eventName, occurredAt, metadata }],
        skipDuplicates: true,
      });
    } catch {
      this.logger.warn({ event: "conversion_record_failed", eventName });
    }
  }
}
