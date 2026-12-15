import { expect,it } from "vitest";
import { browserTest } from "./browser-fixture.js";
it("SALES-19 Painel do vendedor",async()=>{
  const seen:string[]=[];
  await browserTest("seller",`import {SellerWorkspace} from "./src/pages/sales-rotation/SellerWorkspace.tsx";
    const Screen=()=> <SellerWorkspace base={location.origin} context={{merchant_id:"local",user_id:"a",role:"SELLER"}} onLogout={()=>{}}/>`,async page=>{
    await page.route("**/merchants/**",r=>{
      seen.push(r.request().url());
      return r.fulfill({json:{position:2,rows:[],details:[],page:1,hasMore:false}});
    });
    await page.route("**/support/whatsapp/conversations**",r=>r.fulfill({json:{data:[],has_more:false}}));
  },async page=>{
    await page.getByText(/Sua posição no rodízio/).waitFor();
    await page.getByRole("tab",{name:"Conversas"}).click();
    await page.getByText("Nenhuma conversa na fila").waitFor();
    await page.getByRole("tab",{name:"Meu extrato"}).click();
    await page.getByRole("button",{name:"Hoje",exact:true}).click();
    await page.getByText(/Sua posição no rodízio/).waitFor();
    await page.setViewportSize({width:390,height:900});
    const logout=await page.getByRole("button",{name:"Sair"}).boundingBox();
    expect(logout!.x+logout!.width).toBeLessThanOrEqual(390);
    expect(seen.length).toBeGreaterThanOrEqual(2);
    expect(seen.every(url=>url.includes("/local/sales/statement?")&&!url.includes("sellerId"))).toBe(true);
    expect(await page.getByText("Equipe",{exact:true}).count()).toBe(0);
  });
},60000);
