import { expect,it } from "vitest";
import { browserTest } from "./browser-fixture.js";
it("SALES-16 Tela de equipe",async()=>{
  let saved:any,invite:any,changed:any;
  await browserTest("team",`import {TeamPage} from "./src/pages/team-page.tsx";
    const Screen=()=> <TeamPage apiBaseUrl={location.origin} me={{id:"local",role:"OWNER"}}/>`,async page=>{
    await page.route("**/merchants/local/team/invite",r=>{invite=r.request().postDataJSON();return r.fulfill({json:{}})});
    await page.route("**/merchants/local/team/ana/role",r=>{changed=r.request().postDataJSON();return r.fulfill({json:{}})});
    await page.route("**/merchants/local/team",r=>r.fulfill({json:{members:["ana","bia"].map(id=>({id,userId:id,email:id+"@example.invalid",role:"SELLER"}))}}));
    await page.route("**/merchants/local/sales/policy",r=>{
      if(r.request().method()==="PUT")saved=r.request().postDataJSON();
      return r.fulfill({json:saved?{...saved,version:1}:{enabled:false,mode:"traditional",rateBps:400,version:0,lastSellerId:"removed",members:["ana","removed","bia"].map(id=>({id,paused:false}))}});
    });
  },async page=>{
    await page.getByRole("button",{name:"Convidar membro"}).first().click();
    await page.getByPlaceholder("Maria Silva").fill("Nome teste");
    await page.getByPlaceholder("pessoa@sualoja.com").fill("teste@example.invalid");
    await page.locator("#team-invite select").selectOption("SELLER");
    await page.getByRole("button",{name:"Enviar convite"}).click();
    await page.locator("#team-invite").waitFor({state:"hidden"});
    expect(invite.role).toBe("SELLER");
    const role=page.getByLabel("Função de ana@example.invalid");
    await role.selectOption("STAFF");
    await page.getByLabel("Comissão de ana@example.invalid").waitFor({state:"hidden"});
    expect(changed.role).toBe("STAFF");
    await role.selectOption("SELLER");
    await page.getByLabel("Comissão de ana@example.invalid").waitFor();
    expect(changed.role).toBe("SELLER");
    expect(await page.getByRole("checkbox").count()).toBe(0);
    await page.getByRole("switch",{name:"Ativar rodízio"}).click();
    await page.getByLabel("Modelo de distribuição").selectOption("hybrid");
    await page.getByText("Próxima venda automática · bia@example.invalid").waitFor();
    await page.getByRole("button",{name:"Retirar bia@example.invalid"}).click();
    await page.getByRole("button",{name:"Incluir bia@example.invalid"}).click();
    await page.getByLabel("Comissão de bia@example.invalid").fill("5.25");
    await page.getByRole("button",{name:"Subir bia@example.invalid"}).click();
    await page.getByRole("switch",{name:/Pausar.*ana/}).click();
    expect(await page.getByRole("switch",{name:/Pausar.*ana/}).getAttribute("aria-checked")).toBe("true");
    await page.getByRole("button",{name:"Salvar rodízio"}).click();
    await page.getByText("Rodízio salvo.").waitFor();
    await page.getByText("Próxima venda automática · bia@example.invalid").waitFor();
    expect(saved).toMatchObject({enabled:true,mode:"hybrid",members:[{id:"bia",rateBps:525},{id:"ana",paused:true}]});
  });
},60000);
