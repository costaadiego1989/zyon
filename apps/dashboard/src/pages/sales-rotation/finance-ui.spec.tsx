import { expect,it } from "vitest";
import { browserTest } from "./browser-fixture.js";
it("SALES-18 Tela de comissões",async()=>{
  let state="ready";
  let params=new URLSearchParams();
  await browserTest("finance",`import {FinancePage} from "./src/pages/finance/FinancePage.tsx";
    const Screen=()=> <FinancePage apiBaseUrl={location.origin} me={{id:"local",role:"OWNER"}}/>`,async page=>{
    await page.route("**/finance/**",r=>r.request().resourceType()==="fetch"?r.fulfill({status:503,json:{}}):r.fallback());
    await page.route("**/sales/report?*",r=>{
      if(state==="empty")return r.fulfill({json:{rows:[],details:[],page:1,hasMore:false}});
      if(state==="error")return r.fulfill({status:503,json:{}});
      params=new URL(r.request().url()).searchParams;
      return r.fulfill({json:{from:params.get("from"),to:params.get("to"),rows:[{label:"Ana",sellerId:"ana",count:1,rotation:0,assisted:1,baseCents:25000,creditCents:1000,balance:600,adjustments:-400,average:25000,conversion:50}],details:[{movement:"credit",sellerId:"ana",amountCents:1000,orderId:"pedido-42",rateBps:400,origin:"assisted",baseCents:25000,occurredAt:"2026-12-15T12:00:00Z"}],page:1,hasMore:false}});
    });
  },async page=>{
    await page.getByText("Comissões",{exact:true}).first().click();
    await page.getByLabel("Data inicial").fill("2026-12-01");
    await page.getByLabel("Data final").fill("2026-12-15");
    await page.getByRole("button",{name:"Ana",exact:true}).click();
    await page.getByText("pedido-42",{exact:true}).waitFor();
    const report=page.locator(".sales-report");
    for(const value of ["250,00","10,00","-R$ 4,00","6,00","Venda assistida","4%","50%"]){
      expect((await report.innerText()).replace(/\s/g," ")).toContain(value);
    }
    const download=page.waitForEvent("download");
    await page.getByRole("button",{name:"Exportar comissões"}).click();
    const file=await download;
    expect(params.get("sellerId")).toBe("ana");
    expect(file.suggestedFilename()).toBe("comissoes-2026-12-01-2026-12-15.csv");
    expect(await (await import("node:fs/promises")).readFile(await file.path(),"utf8")).toContain("pedido-42");
    state="empty";
    await page.getByRole("button",{name:"Todos os vendedores"}).click();
    await page.getByText("Sem comissões neste período").waitFor();
    state="error";
    await page.getByRole("button",{name:"Atualizar",exact:true}).click();
    await page.getByText(/Não foi possível carregar as comissões/).waitFor();
    state="ready";
    await page.getByRole("button",{name:"Tentar novamente"}).click();
    await page.getByText("pedido-42",{exact:true}).waitFor();
  });
},60000);
