import { expect, it } from "vitest";
import { browserTest } from "../sales-rotation/browser-fixture.js";

it("compares WhatsApp charges without sending a campaign or carrying a rate to another category", async () => {
  await browserTest("meta-guide", `
    import { MarketingPage } from "./src/pages/marketing/MarketingPage.tsx";
    function Screen() {
      return <MarketingPage apiBaseUrl={location.origin} me={{id:"store",role:"OWNER"}} initialTab="campaigns"/>;
    }
  `, async page => {
    await page.route("**/campaigns**", route => route.fulfill({ json: [] }));
  }, async page => {
    await page.getByRole("tab", { name: "Guia da Meta" }).click();
    const guide = page.getByRole("tabpanel", { name: "Guia da Meta" });
    const total = guide.locator("output");
    expect(await guide.getByRole("radio").count()).toBe(4);
    const rate = guide.getByLabel("Tarifa por entrega (R$)");
    await rate.fill("0,12345");
    expect(await total.innerText()).toContain("12,35");
    await rate.fill("-1");
    expect(await total.innerText()).toContain("—");
    await guide.getByRole("radio", { name: /Marketing/ }).focus();
    await page.keyboard.press("ArrowRight");
    expect(await guide.getByRole("radio", { name: /Utilidade/ }).isChecked()).toBe(true);
    expect(await rate.inputValue()).toBe("");
    await guide.getByRole("checkbox").check();
    expect(await total.innerText()).toContain("0,00");
    await guide.getByRole("radio", { name: /Autenticação/ }).check();
    expect(await total.innerText()).toContain("—");
    await guide.getByRole("radio", { name: /Atendimento/ }).check();
    expect(await total.innerText()).toContain("0,00");
    await guide.getByRole("radio", { name: /Marketing/ }).check();
    for (const width of [360, 631, 1024, 1440]) {
      await page.setViewportSize({width, height: 850});
      expect(await page.getByRole("tablist").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      expect(await guide.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    }
    expect(await guide.getByRole("link", {name:"Ver tarifas da Meta"}).getAttribute("target")).toBe("_blank");
  });
}, 90000);
