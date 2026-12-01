import { Injectable, Inject, Logger } from "@nestjs/common";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import type { PrismaClient } from "@prisma/client";

export interface BuyerOrderFact {
  merchantId: string; orderId: string; externalOrderId: string; total: string; currency: string;
  amountUnit: "major_currency"; status: string; trackingCode: string | null; completedAt: string;
}

/**
 * Service to build buyer order context for support chat.
 * Queries recent completed orders for a buyer to provide context about order status and tracking.
 */
@Injectable()
export class BuyerOrderContextService {
  private readonly logger = new Logger(BuyerOrderContextService.name);

  constructor(@Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient) {}

  async getRecentOrdersFacts(merchantId: string, globalUserId?: string): Promise<BuyerOrderFact[]> {
    if (!globalUserId) return [];
    try {
      const orders = await this.prisma.completedOrder.findMany({ where: { merchantId, session: { globalUserId } },
        select: { id: true, merchantId: true, externalOrderId: true, orderTotal: true, currency: true,
          status: true, trackingCode: true, completedAt: true }, orderBy: { completedAt: "desc" }, take: 3 });
      if (orders.some(order => order.merchantId !== merchantId)) return [];
      return orders.map(order => ({ merchantId: order.merchantId, orderId: order.id, externalOrderId: order.externalOrderId,
        total: order.orderTotal.toString(), currency: order.currency, amountUnit: "major_currency", status: order.status,
        trackingCode: order.trackingCode, completedAt: order.completedAt.toISOString() }));
    } catch { this.logger.warn("buyer_order_facts_unavailable"); return []; }
  }

  /**
   * Get recent orders context for a buyer.
   * Used by support chat to answer "where is my order" type questions.
   *
   * @param merchantId - Tenant boundary
   * @param globalUserId - Optional buyer identifier; returns null if not provided
   * @returns Human-readable order context, or null if no orders or no globalUserId
   */
  async getRecentOrdersContext(merchantId: string, globalUserId?: string): Promise<string | null> {
    if (!globalUserId) {
      return null;
    }

    try {
      // Query up to 3 recent completed orders for this buyer on this merchant
      const orders = await this.prisma.completedOrder.findMany({
        where: {
          merchantId,
          session: {
            globalUserId,
          },
        },
        orderBy: {
          completedAt: "desc",
        },
        take: 3,
      });

      if (!orders.length) {
        return null;
      }

      // Build context string with order details
      const orderLines = orders.map((order) => {
        const parts: string[] = [];

        // Order identifier
        if (order.externalOrderId) {
          parts.push(`Pedido #${order.externalOrderId}`);
        } else {
          parts.push(`Pedido ${order.id}`);
        }

        // Total
        parts.push(`Total: R$${order.orderTotal}`);

        // Status
        if (order.status) {
          parts.push(`Status: ${order.status}`);
        }

        // Tracking code
        if (order.trackingCode) {
          parts.push(`Rastreio: ${order.trackingCode}`);
        }

        // Completion date
        if (order.completedAt) {
          const date = new Date(order.completedAt);
          parts.push(`Data: ${date.toLocaleDateString("pt-BR")}`);
        }

        return parts.join(" | ");
      });

      const context = `Pedidos recentes do cliente:\n${orderLines.join("\n")}`;
      return context;
    } catch {
      this.logger.warn("buyer_order_context_unavailable");
      return null;
    }
  }
}
