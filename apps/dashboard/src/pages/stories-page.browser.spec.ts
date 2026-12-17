import { expect, it } from "vitest";
import { browserTest } from "./sales-rotation/browser-fixture.js";

it("centers story actions and lets the merchant cancel deletion", async () => {
  await browserTest("stories-actions", `
    import { StoriesPage } from "./src/pages/stories-page.tsx";
    function Screen() { return <StoriesPage apiBaseUrl={location.origin} me={{id:"merchant"}} />; }
  `, async page => {
    await page.route("https://fonts.googleapis.com/**", route => route.abort());
    await page.route("**/story-manager/categories", route => route.fulfill({ json: [{ id: "cat", name: "Verão" }] }));
    await page.route("**/story-manager/categories/cat/stories", route => route.fulfill({
      json: [{ id: "item", internalName: "Campanha", isPublished: false, title: "Oferta", duration: 7, imageUrl: "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=" }],
    }));
  }, async page => {
    const remove = page.getByRole("button", { name: /Remover story/ });
    await remove.waitFor({ timeout: 8000 });
    for (const width of [360, 631, 1024, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      for (const button of [remove, page.getByRole("button", { name: /Editar story/ })]) {
        const offsets = await button.evaluate(el => {
          const target = el.getBoundingClientRect();
          const icon = el.querySelector("svg")!.getBoundingClientRect();
          return [target.width, target.height, icon.width,
            Math.abs(icon.left + icon.right - target.left - target.right) / 2,
            Math.abs(icon.top + icon.bottom - target.top - target.bottom) / 2];
        });
        expect(offsets.slice(0, 3)).toEqual([44, 44, 16]);
        expect(Math.max(...offsets.slice(3))).toBeLessThanOrEqual(1);
      }
    }
    await page.route("**/story-manager/item", route => route.fulfill({
      json: { id: "item", internalName: "Campanha", title: "Oferta", isPublished: true, duration: 7 },
    }));
    await page.getByRole("button", { name: "Editar story Campanha" }).click();
    const publish = page.getByRole("button", { name: "Salvar e publicar" });
    const name = page.getByLabel(/Nome interno/);
    await name.fill(" ");
    expect(await publish.isDisabled()).toBe(true);
    await name.fill("Campanha");
    const request = page.waitForRequest(req => req.method() === "PATCH");
    await publish.click();
    expect((await request).postDataJSON()).toEqual({ isPublished: true });
    await publish.waitFor({ state: "hidden" });
    expect(await page.getByText("Rascunho", { exact: true }).count()).toBe(0);
    await remove.click();
    await page.getByRole("button", { name: "Cancelar" }).click();
    expect(await remove.isVisible()).toBe(true);
  });
}, 60000);
