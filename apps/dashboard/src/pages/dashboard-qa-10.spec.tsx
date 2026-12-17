// @vitest-environment jsdom
import { act } from "react";
import { expect, it, vi } from "vitest";
import { ui } from "./meta-ads-agent/test-helpers.js";
import { usePostSalePage } from "./post-sale/usePostSalePage.js";
import { PostSalePage } from "./post-sale/PostSalePage.js";
const api = {
  getPostSaleStats: async () => ({ totalReviewsReceived: 20, npsByClassification: { promoters: 0, passives: 0, detractors: 0 } }),
  getPostSaleReviews: async (page: number) => ({ items: Array.from({ length: page === 1 ? 20 : 3 }, (_, id) => ({ id: String(id), rating: 5, moderationStatus: page === 1 ? "approved" : "pending" })), total: 23 }),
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

it("ZQA35 renders the same total on the card, tab and paginated list", async () => {
  const view = ui();
  try {
    await view.render(<PostSalePage apiBaseUrl="" me={{ id: "shop" } as never} />);
    await view.click("Avaliações (23)");
    for (const size of [20, 3]) {
      expect(view.container.querySelectorAll("tbody tr")).toHaveLength(size);
      expect(view.container.textContent).toContain("Avaliações (23)");
      expect(view.container.textContent).toContain("de 23");
      expect(Array.from(view.container.querySelectorAll("*")).some(el => el.textContent === "23")).toBe(true);
      if (size === 20) await view.click("Próxima página");
    }
  } finally { await view.close(); }
});
