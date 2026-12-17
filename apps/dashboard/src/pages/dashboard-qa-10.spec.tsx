// @vitest-environment jsdom
import { act } from "react";
import { expect, it, vi } from "vitest";
import { ui } from "./meta-ads-agent/test-helpers.js";
import { usePostSalePage } from "./post-sale/usePostSalePage.js";
const api = {
  getPostSaleStats: async () => ({ totalReviewsReceived: 20 }),
  getPostSaleReviews: async (page: number) => ({ items: Array(page === 1 ? 20 : 3).fill({ moderationStatus: "pending" }), total: 23 }),
  getPostSaleNps: async () => ({ items: [], total: 0 }),
};
vi.mock("../hooks/useApi.js", () => ({ useApi: () => api }));
it("ZQA35 counts all 23 received reviews on both pages even when only 20 are approved", async () => {
  const view = ui();
  const me = { id: "m" } as never;
  let vm!: ReturnType<typeof usePostSalePage>;
  function Probe() { vm = usePostSalePage({ me }); return null; }
  try {
    await view.render(<Probe />);
    expect(vm.reviewsTotal).toBe(23);
    await act(async () => vm.setReviewsPage(2));
    expect(vm.reviews).toHaveLength(3);
    expect(vm.reviewsTotal).toBe(23);
  } finally { await view.close(); }
});
