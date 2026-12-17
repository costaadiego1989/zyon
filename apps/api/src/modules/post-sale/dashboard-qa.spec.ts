import test from "node:test";
import assert from "node:assert/strict";
import { GetPostSaleDashboardUseCase } from "./application/use-cases/get-post-sale-dashboard.use-case.js";
test("received includes unmoderated reviews, independent of storefront visibility", async () => {
  const stats = new GetPostSaleDashboardUseCase(
    { countAll: async () => 0, countByStatus: async () => 0 } as never,
    { list: async (filter: {merchantId: string}) => {
      assert.equal(filter.merchantId, "m");
      assert.equal("moderationStatus" in filter, false);
      return { total: 23, items: [] };
    } } as never,
    { averageScore: async () => null, countByClassification: async () => 0 } as never);
  assert.equal((await stats.execute("m")).totalReviewsReceived, 23);
});
