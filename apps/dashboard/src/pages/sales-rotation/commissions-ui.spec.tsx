import { expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { browserTest } from "./browser-fixture.js";
import { calendarMonth } from "./CommissionView.js";

it("usa o mês civil inclusive em ano bissexto", () => {
  expect(calendarMonth("2024-02").to).toBe("2024-02-29");
  expect(calendarMonth("2026-02").to).toBe("2026-02-28");
  expect(calendarMonth("2026-12").to).toBe("2026-12-31");
});
it("SALES-18 Comissões em Equipe mantém vendedor, recorta o dia e exporta o mês", async () => {
  let params = new URLSearchParams();
  await browserTest(
    "team-report",
    `import {TeamPage} from "./src/pages/team-page.tsx";
   const Screen=()=> <TeamPage apiBaseUrl={location.origin} me={{id:"local",role:"OWNER"}}/>`,
    async (page) => {
      await page.route("**/merchants/local/team", (r) =>
        r.fulfill({
          json: {
            members: ["ana", "bia", "carla"].map((id) => ({
              id,
              userId: id,
              email: id + "@exemplo.com.br",
              role: "SELLER",
            })),
          },
        })
      );
      await page.route("**/sales/report?*", (r) => {
        params = new URL(r.request().url()).searchParams;
        const details = [
          ["ana", "15", 50000],
          ["bia", "15", 80000],
          ["ana", "16", 10000],
        ]
          .map(([id, day, base], i) => ({
            orderId: "pedido-" + (i + 1),
            sellerId: String(id),
            occurredAt: "2026-12-" + day + "T12:30:00Z",
            movement: "credit",
            origin: i === 2 ? "assisted" : "rotation",
            rateBps: 400,
            baseCents: Number(base),
            amountCents: Number(base) * 0.04,
            disputed: false,
          }))
          .filter(
            (m) =>
              (!params.get("sellerId") || params.get("sellerId") === m.sellerId) &&
              m.occurredAt.slice(0, 10) >= params.get("from")! &&
              m.occurredAt.slice(0, 10) <= params.get("to")!
          );
        const rows = [...new Set(details.map((m) => m.sellerId))].map((sellerId) => {
          const items = details.filter((m) => m.sellerId === sellerId);
          const count = items.length,
            assisted = items.filter((m) => m.origin === "assisted").length,
            baseCents = items.reduce((n, m) => n + m.baseCents, 0);
          return {
            sellerId,
            label: sellerId + "@exemplo.com.br",
            count,
            rotation: count - assisted,
            assisted,
            baseCents,
            creditCents: baseCents * 0.04,
            adjustments: 0,
            balance: baseCents * 0.04,
            average: baseCents / count,
            conversion: null,
          };
        });
        return r.fulfill({ json: { rows, details, page: 1, hasMore: false } });
      });
    },
    async (page) => {
      await page.getByRole("tab", { name: "Comissões" }).click();
      await page.getByLabel("Mês de referência").fill("2026-12");
      await page.getByText("pedido-2", { exact: true }).waitFor();
      const filter = page.getByLabel("Filtrar por vendedor");
      await filter.selectOption("ana");
      await page.getByText(/Conversão assistida/).waitFor();
      const kpis = page.locator(".commission-view .stat-card-group");
      expect(await kpis.innerText()).toContain("24,00");
      expect(await kpis.innerText()).toContain("300,00");
      await page.getByRole("button", { name: "Dia", exact: true }).click();
      await page.getByLabel("Dia de referência").fill("2026-12-16");
      await page.getByText("pedido-3", { exact: true }).waitFor();
      expect(await filter.inputValue()).toBe("ana");
      expect(params.get("from")).toBe("2026-12-16");
      expect(params.get("to")).toBe("2026-12-16");
      expect(await kpis.innerText()).toContain("4,00");
      expect(await page.getByText("pedido-1", { exact: true }).count()).toBe(0);
      await page.getByRole("button", { name: "Mês", exact: true }).click();
      await page.getByLabel("Mês de referência").fill("2026-12");
      await page.getByText("pedido-1", { exact: true }).waitFor();
      const file = page.waitForEvent("download");
      await page.getByRole("button", { name: "Exportar comissões" }).click();
      const csv = await readFile(await (await file).path(), "utf8");
      expect(csv).toContain("pedido-1");
      expect(csv).toContain("pedido-3");
      expect(csv).not.toContain("pedido-2");
      expect(params.get("from")).toBe("2026-12-01");
      expect(params.get("to")).toBe("2026-12-31");
      expect(params.get("sellerId")).toBe("ana");
      await filter.selectOption("carla");
      await page.getByText("Sem comissões neste período").waitFor();
      await filter.selectOption("ana");
      await page.getByText("pedido-1", { exact: true }).waitFor();
      for (const width of [360,390,768]) {
        await page.setViewportSize({width,height:900});
        expect(await page.locator(".commission-view .table-wrap").evaluateAll(tables =>
          tables.every(table => table.scrollWidth <= table.clientWidth + 1)
        )).toBe(true);
      }
    }
  );
}, 60000);
