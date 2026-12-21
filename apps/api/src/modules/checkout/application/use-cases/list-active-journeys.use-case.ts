import { BadRequestException, Inject, Injectable } from "@nestjs/common";
import type { PrismaClient } from "@prisma/client";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import { journeyWhere, type JourneyOriginFilters } from "../services/journey-filters.js";

export interface ActiveJourneyFilters extends JourneyOriginFilters {
  page?: number;
  pageSize?: number;
}

@Injectable()
export class ListActiveJourneysUseCase {
  constructor(@Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient) {}

  async execute(merchantId: string, filters: ActiveJourneyFilters = {}, media = false, now = new Date()) {
    const { page = 1, pageSize = 10, channel = "all", campaignId, adId } = filters;
    const skip = (page - 1) * pageSize;
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isInteger(pageSize)
      || pageSize < 1 || pageSize > 100 || skip > 2147483647) throw new BadRequestException("journey_page");
    const minutes = 30;
    const from = new Date(now.getTime() - minutes * 60000);
    return this.prisma.$transaction(async tx => {
      const scope = await journeyWhere(tx, merchantId, filters, media);
      const where = { ...scope, lastActivityAt: { gte: from, lte: now } };
      const total = await tx.salesJourney.count({ where });
      const rows = await tx.salesJourney.findMany({
        where, skip, take: pageSize, orderBy: [{ lastActivityAt: "desc" }, { id: "asc" }],
        select: { id: true, entryChannel: true, entryCampaignId: media, entryAdId: media, lastActivityAt: true,
          productViewedAt: true, cartAddedAt: true, checkoutStartedAt: true, paymentSelectedAt: true, paymentConfirmedAt: true },
      });
      const risk = rows.length ? await tx.$queryRaw<Array<{ id: string; score: number }>>`
        SELECT DISTINCT ON (b.journey_id) b.journey_id AS id, c.abandonment_score AS score
        FROM sales_journey_bindings b JOIN checkout_sessions c USING(merchant_id,session_id)
        WHERE b.merchant_id = ${merchantId} AND b.journey_id = ANY(${rows.map(row => row.id)}::text[])
          AND b.session_kind IN ('cart','checkout')
        ORDER BY b.journey_id, c.updated_at DESC, c.session_id DESC
      ` : [];
      const scores = new Map(risk.map(row => [row.id, row.score]));
      const sessions = rows.map(row => ({
        journeyId: row.id, lastActivityAt: row.lastActivityAt.toISOString(),
        entryChannel: row.entryChannel === "whatsapp" || row.entryChannel === "storefront" ? row.entryChannel : "unknown",
        stage: row.paymentConfirmedAt ? "payment_confirmed" : row.paymentSelectedAt ? "payment_selected"
          : row.checkoutStartedAt ? "checkout_started" : row.cartAddedAt ? "cart_added"
          : row.productViewedAt ? "product_viewed" : "entry",
        abandonmentScore: scores.get(row.id) ?? null,
        ...(media ? { campaignId: row.entryCampaignId, adId: row.entryAdId } : {}),
      }));
      return { sessions, total, page, pageSize, filters: { channel, ...(media ? { campaignId, adId } : {}) },
        window: { minutes, from: from.toISOString(), to: now.toISOString() } };
    }, { isolationLevel: "RepeatableRead" });
  }
}
