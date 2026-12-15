import { expect,it } from "vitest";
import { browserTest } from "./browser-fixture.js";
it("SALES-16 Tela de equipe",async()=>{
  let saved:any;
  await browserTest("team",`import {TeamPage} from "./src/pages/team-page.tsx";
    const Screen=()=> <TeamPage apiBaseUrl={location.origin} me={{id:"local",role:"OWNER"}}/>`,async page=>{
    await page.route("**/merchants/local/team",r=>r.fulfill({json:{members:["ana","bia"].map(id=>({id,userId:id,email:id+"@example.invalid",role:"SELLER"}))}}));
    await page.route("**/merchants/local/sales/policy",r=>{
      if(r.request().method()==="PUT")saved=r.request().postDataJSON();
      return r.fulfill({json:saved?{...saved,version:1}:{enabled:false,mode:"traditional",rateBps:400,version:0,members:[]}});
    });
  },async page=>{
    await page.getByRole("switch",{name:"Ativar rodízio"}).click();
    await page.getByLabel("Modelo de distribuição").selectOption("hybrid");
    await page.getByRole("button",{name:"Incluir ana@example.invalid"}).click();
    await page.getByRole("button",{name:"Incluir bia@example.invalid"}).click();
    await page.getByLabel("Comissão de bia@example.invalid").fill("5.25");
    await page.getByRole("button",{name:"Subir bia@example.invalid"}).click();
    await page.getByRole("switch",{name:/Pausar.*ana/}).click();
    expect(await page.getByRole("switch",{name:/Pausar.*ana/}).getAttribute("aria-checked")).toBe("true");
    await page.getByRole("button",{name:"Salvar rodízio"}).click();
    await page.getByText("Rodízio salvo.").waitFor();
    expect(saved).toMatchObject({enabled:true,mode:"hybrid",members:[{id:"bia",rateBps:525},{id:"ana",paused:true}]});
  });
},60000);
