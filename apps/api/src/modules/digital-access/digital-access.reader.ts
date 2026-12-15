import { Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { PrismaClient } from "@prisma/client";
import { PRISMA_CROSS_MERCHANT_CLIENT } from "../../shared/persistence/persistence.module.js";
import { DigitalDownloadLinkService } from "../notifications/domain/services/digital-download-link.service.js";
import { digitalGrantAvailable } from "./digital-access.policy.js";
export interface BuyerDigitalProduct {
  id: string; name: string; status: "available" | "expired" | "unavailable"; expiresAt: string; url?: string;
}
@Injectable()
export class DigitalAccessReader {
  constructor(@Inject(PRISMA_CROSS_MERCHANT_CLIENT) private readonly prisma: PrismaClient,
    @Inject(DigitalDownloadLinkService) private readonly links: DigitalDownloadLinkService) {}
  async forBuyer(input: { globalUserId: string; merchantId: string; orderId: string }) {
    const order = await this.prisma.completedOrder.findFirst({ where: { merchantId: input.merchantId,
      externalOrderId: input.orderId, session: { globalUserId: input.globalUserId } }, select: { id: true } });
    if (!order) throw new NotFoundException("digital_order_not_found");
    return this.list(input.merchantId, order.id);
  }
  async forCheckout(input: { merchantId: string; sessionId: string; paymentIntentId: string }) {
    const payment = await this.prisma.paymentIntent.findFirst({ where: { id: input.paymentIntentId,
      merchantId: input.merchantId, sessionId: input.sessionId }, select: { providerPaymentId: true, status: true } });
    if (!payment) throw new NotFoundException("payment_intent_not_found");
    if (payment.status !== "approved" || !payment.providerPaymentId) return { products: [] };
    const order = await this.prisma.completedOrder.findFirst({ where: { merchantId: input.merchantId,
      sessionId: input.sessionId, externalOrderId: payment.providerPaymentId }, select: { id: true } });
    return order ? this.list(input.merchantId, order.id, input.paymentIntentId) : { products: [] };
  }
  private async list(merchantId: string, orderId: string, paymentIntentId?: string): Promise<{ products: BuyerDigitalProduct[] }> {
    const grants = await this.prisma.digitalEntitlement.findMany({ where: { merchantId, orderId,
      ...(paymentIntentId ? { paymentIntentId } : {}) }, include: { order: true, payment: true }, orderBy: { productName: "asc" } });
    return { products: await Promise.all(grants.map(async grant => {
      const available = await digitalGrantAvailable(this.prisma, grant);
      const status = available ? "available" as const : grant.expiresAt.getTime() <= Date.now() ? "expired" as const : "unavailable" as const;
      return { id: grant.id, name: grant.productName, status, expiresAt: grant.expiresAt.toISOString(), ...(available ? { url: this.links.issue(grant) } : {}) };
    })) };
  }
}
