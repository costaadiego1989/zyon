// @vitest-environment jsdom
import { test, expect, vi } from "vitest";
import { ui } from "./test-helpers.js";
import { overview } from "./fixtures.js";
import { PendingImages } from "./PendingImages.js";
for (const balance of [0.5, 1])
  test("ADS-05 ADS-07 approval with " + balance + " credits", async () => {
    const screen = ui();
    try {
      const data = overview();
      data.entitled = true;
      data.pendingImageApprovals = ["one"];
      data.media = [
        {
          id: "one",
          campaignId: "campaign",
          productId: "product",
          variantId: "variant",
          productVersion: "1",
          url: "https://example.test/art",
          createdAt: "2026-12-15T00:00:00Z",
        },
      ];
      data.wallet.monthlyAvailable = balance;
      const approve = vi
          .fn()
          .mockResolvedValue({ ...data.wallet, monthlyAvailable: 0.25 }),
        refresh = vi.fn().mockResolvedValue(undefined);
      await screen.render(
        <PendingImages overview={data} approve={approve} onUpdated={refresh} />
      );
      expect(screen.container.querySelector("button")?.disabled).toBe(
        balance < 0.75
      );
      if (balance < 0.75) {
        expect(screen.container.textContent).toContain("Saldo insuficiente");
        expect(approve).not.toHaveBeenCalled();
        return;
      }
      await screen.click("Aprovar imagem 1 por 0,75 crédito");
      expect(approve).toHaveBeenCalledWith("one");
      expect(refresh).toHaveBeenCalledTimes(1);
      expect(screen.container.textContent).toContain("Saldo de 0,25");
    } finally {
      await screen.close();
    }
  });
