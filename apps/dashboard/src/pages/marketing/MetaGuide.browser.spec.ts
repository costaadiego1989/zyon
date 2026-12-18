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
    expect(await guide.locator(".meta-guide__price").allTextContents()).toEqual(["R$ 0,3217", "R$ 0,0350", "R$ 0,0350", "R$ 0,0350"]);
    expect(await total.innerText()).toContain("32,17");
    await rate.fill("0,12345");
    expect(await total.innerText()).toContain("12,35");
    await rate.fill("-1");
    expect(await total.innerText()).toContain("—");
    await guide.getByRole("radio", { name: /Marketing/ }).focus();
    await page.keyboard.press("ArrowRight");
    expect(await guide.getByRole("radio", { name: /Utilidade/ }).isChecked()).toBe(true);
    expect(await rate.inputValue()).toBe("0,0350");
    expect(await total.innerText()).toContain("3,50");
    await guide.getByRole("radio", { name: /Autenticação/ }).check();
    expect(await total.innerText()).toContain("3,50");
    await guide.getByRole("radio", { name: /Atendimento/ }).check();
    expect(await total.innerText()).toContain("0,00");
    await guide.getByLabel(/Entregas de atendimento/).fill("950");
    expect(await total.innerText()).toContain("1,75");
    await guide.getByRole("radio", { name: /Marketing/ }).check();
    for (const width of [360, 631, 1024, 1440]) {
      await page.setViewportSize({width, height: 850});
      expect(await page.getByRole("tablist").evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      expect(await guide.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    }
    expect(await guide.getByRole("link", {name:"Ver tarifas da Meta"}).getAttribute("target")).toBe("_blank");
  });
}, 90000);

it("estimates the campaign separately and only applies rounded limits on confirmation", async () => {
  await browserTest("campaign-estimate", `
    import { CampaignEditor } from "./src/pages/marketing/CampaignEditor.tsx";
    import "./src/pages/marketing/marketing.css";
    function Screen() {return <CampaignEditor busy={false} onSave={()=>{throw Error("unexpected submit")}} onCancel={()=>{throw Error("lost draft")}} />;}
  `, async () => {}, async page => {
    const editor = page.getByRole("dialog", { name: "Nova campanha" });
    const name = editor.getByLabel("Nome da campanha");
    const open = editor.getByRole("button", { name: "Estimar custo" });
    const modal = page.getByRole("dialog", { name: "Estimar custo da campanha" });
    const budget = editor.getByLabel(/Limite estimado/);
    expect(await editor.locator(".meta-guide__rate").innerText()).toContain("0,3217");
    for (const width of [320, 360, 390, 430]) {
      await page.setViewportSize({width, height: 780});
      await editor.evaluate(async el => Promise.all(el.getAnimations({subtree:true}).filter(a=>a.effect?.getTiming().iterations !== Infinity).map(a=>a.finished.catch(()=>{}))));
      const starts = await editor.locator("h2, h3, p, legend, label, .meta-guide__price, .ui-dialog__footer button:first-child")
        .evaluateAll(nodes => nodes.map(node => node.getBoundingClientRect().left));
      expect(Math.max(...starts) - Math.min(...starts), JSON.stringify({width,starts})).toBeLessThanOrEqual(1);
    }
    await name.fill("Teste de oferta");
    await budget.fill("50,00");
    await open.click();
    await modal.getByLabel("Mensagens entregues").fill("50");
    await page.keyboard.press("Escape");
    expect(await budget.inputValue()).toBe("50,00");
    await open.click();
    expect(await modal.innerText()).toContain("18/12/2026");
    expect(await modal.locator("output").innerText()).toContain("32,17");
    const apply = modal.getByRole("button", { name: "Aplicar estimativa" });
    await modal.getByLabel("Tarifa por entrega (R$)").fill("-1");
    expect(await apply.isDisabled()).toBe(true);
    await modal.getByLabel("Tarifa por entrega (R$)").fill("0,3217");
    await apply.click();
    expect(await budget.inputValue()).toBe("33,00");
    expect(await editor.getByLabel(/Custo estimado por mensagem/).inputValue()).toBe("0,33");
    expect(await name.inputValue()).toBe("Teste de oferta");
    await open.click();
    for (const width of [320, 360, 390, 430, 631, 1024, 1440]) {
      await page.setViewportSize({width, height: 780});
      expect(await modal.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
      await modal.evaluate(async el => Promise.all(el.getAnimations({subtree:true}).filter(a=>a.effect?.getTiming().iterations !== Infinity).map(a=>a.finished.catch(()=>{}))));
      const left = await modal.locator("h2, .meta-guide__source, label, input, output, p").evaluateAll(
        nodes => nodes.map(node => node.getBoundingClientRect().left)
      );
      expect(Math.max(...left) - Math.min(...left)).toBeLessThanOrEqual(1);
      if (width <= 430) {
        const textStarts = await modal.locator("h2, p, .meta-guide__source span, a, label, output, strong")
          .evaluateAll(nodes => nodes.map(node => {
            const range = document.createRange();
            range.selectNodeContents(node.firstChild!);
            return range.getBoundingClientRect().left;
          }));
        expect(Math.max(...textStarts) - Math.min(...textStarts), JSON.stringify({width,textStarts})).toBeLessThanOrEqual(1);
        const cancel = await modal.getByRole("button", { name: "Cancelar" }).boundingBox();
        expect(Math.abs(cancel!.x - left[0])).toBeLessThanOrEqual(1);
      }
    }
  });
}, 90000);
