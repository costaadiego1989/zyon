import type { Prisma, PrismaClient } from "@prisma/client";
export interface DigitalGrantState {
  status: string; expiresAt: Date; merchantId: string; variantId: string;
  order: { status: string; externalOrderId: string };
  payment: { status: string; amountCents: number; approvedAmountCents: number | null };
}
/** Link issuance and every actual download enforce the same paid-access policy. */
export async function digitalGrantAvailable(db: PrismaClient | Prisma.TransactionClient, grant: DigitalGrantState): Promise<boolean> {
  if (grant.status !== "active" || grant.expiresAt.getTime() <= Date.now() ||
    !["approved", "paid", "processing", "shipped", "delivered"].includes(grant.order.status) ||
    grant.payment.status !== "approved" || grant.payment.approvedAmountCents !== grant.payment.amountCents) return false;
  return !await db.return.findFirst({ where: { merchantId: grant.merchantId, orderId: grant.order.externalOrderId,
    items: { some: { variantId: grant.variantId } }, refund: { is: { status: "COMPLETED" } } }, select: { id: true } });
}
