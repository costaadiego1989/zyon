import { Logger } from "@nestjs/common";
import type { PrismaClient } from "@prisma/client";
import { z } from "zod";
import {
  ConversionEventsService,
  conversionMetadata,
  type ConversionScope,
} from "./conversion-events.service.js";

const linesSchema = z.array(
  z.object({
    variantId: z.string().optional(),
    quantity: z.number().int().positive(),
    unitPriceCents: z.number().int().nonnegative(),
  })
);

export class ConversionAttributionService {
  constructor(private readonly db: PrismaClient) {}
  async paid(scope: ConversionScope, externalOrderId: string) {
    try {
      const [order, started, decisions] = await Promise.all([
        this.db.completedOrder.findUnique({
          where: { merchantId_sessionId_externalOrderId: { ...scope, externalOrderId } },
          select: { id: true, orderTotal: true, shippingCents: true, lineItemsJson: true, completedAt: true },
        }),
        this.db.checkoutEvent.findFirst({
          where: { ...scope, eventName: "conversion_started" },
          select: { metadata: true },
        }),
        this.db.checkoutConversionDecision.findMany({
          where: { ...scope, decision: "accepted" },
          select: { result: true },
          orderBy: { createdAt: "asc" },
        }),
      ]);
      if (!order) return;
      const accepted = decisions.flatMap((d) => {
        const parse = conversionMetadata.safeParse((d.result as { attribution?: unknown })?.attribution);
        return parse.success ? [parse.data] : [];
      });
      const context = conversionMetadata.safeParse(started?.metadata ?? accepted[0]);
      if (!context.success) return;
      const { channel, strategy } = context.data;
      const events = new ConversionEventsService(this.db);
      const orderId = order.id,
        paidCents = Math.round(order.orderTotal.toNumber() * 100);
      await events.record(
        scope,
        "conversion_paid",
        { channel, strategy, stage: "completed", orderId, paidCents },
        order.completedAt
      );
      const lines = linesSchema.parse(order.lineItemsJson ?? []);
      const gross = lines.reduce((n, l) => n + l.unitPriceCents * l.quantity, 0);
      const merchandise = Math.min(gross, paidCents - (order.shippingCents ?? 0));
      if (merchandise <= 0) return;
      const credited = new Set<string>();
      for (const data of accepted) {
        if (
          data.feature !== "complement" ||
          !data.offerId ||
          !data.variantId ||
          !data.quantity ||
          credited.has(data.variantId)
        )
          continue;
        const matches = lines.filter((l) => l.variantId === data.variantId);
        if (matches.length !== 1) continue;
        const line = matches[0];
        const quantity = Math.min(data.quantity, line.quantity);
        const numerator = BigInt(line.unitPriceCents) * BigInt(quantity) * BigInt(merchandise);
        const amount = Number((numerator + BigInt(Math.floor(gross / 2))) / BigInt(gross));
        credited.add(data.variantId);
        await events.record(
          scope,
          "conversion_attributed",
          { ...data, stage: "completed", orderId, quantity, paidCents: amount },
          order.completedAt
        );
      }
    } catch {
      new Logger(ConversionAttributionService.name).warn({ event: "conversion_attribution_failed" });
    }
  }
}
