import { expect, it } from "vitest";
import { browserTest } from "./sales-rotation/browser-fixture.js";

it("keeps table columns, store tabs and cashback configuration reachable", async () => {
  await browserTest("merchant-listing", `
    import { ScrollableListing } from "./src/pages/ScrollableListing.tsx";
    import { Button } from "./src/components/Button.tsx";
    import { TabBar } from "./src/components/TabBar.tsx";
    import "./src/components/dashboard-ui.css";
    import "./src/pages/cashback/cashback.css";
    import "./src/pages/store-settings/store-settings.css";
    function Screen() {
      return <div className="dashboard-ui" style={{padding:16}}>
        <div className="store-settings-page">
          <TabBar tabs={["Empresa","Políticas","Redes sociais","Busca e rastreamento","Orçamento"].map(label=>({key:label,label,icon:null}))}
            activeTab="Empresa" onTabChange={()=>{}} />
        </div>
        <div className="cashback-page"><div className="cashback-state-actions"><Button className="cashback-program-configure">Configurar regra</Button></div></div>
        {["Clientes","Produtos"].map(label => <ScrollableListing key={label} label={label}>
          <table><tbody><tr><td>Nome</td><td align="right">Última coluna</td></tr></tbody></table>
        </ScrollableListing>)}
      </div>;
    }
  `, async () => {}, async page => {
    await page.getByRole("tab", { name:"Orçamento" }).waitFor();
    for (const width of [360,631,1024,1440]) {
      await page.setViewportSize({ width, height: 860 });
      await page.waitForFunction(() => document.querySelectorAll(".listing-scroll-hint").length === (innerWidth < 760 ? 2 : 0));
      const valid = await page.evaluate(() => {
        const controls = document.querySelectorAll(".tab-bar, .cashback-program-configure");
        return document.documentElement.scrollWidth <= innerWidth && Array.from(controls).every(el => el.scrollWidth <= el.clientWidth + 1)
          && Array.from(document.querySelectorAll(".listing-scroll")).every(el => {
            const left = el.getBoundingClientRect().left;
            el.scrollLeft = 0;
            if (el.querySelector("td")!.getBoundingClientRect().left < left - 1) return false;
            el.scrollLeft = el.scrollWidth;
            return el.querySelector("td:last-child")!.getBoundingClientRect().right <= left + el.clientWidth + 1;
          });
      });
      expect(valid, String(width)).toBe(true);
    }
  });
}, 60000);
