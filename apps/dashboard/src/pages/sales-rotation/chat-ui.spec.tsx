import { expect,it } from "vitest";
import { browserTest } from "./browser-fixture.js";
it("SALES-17 Tela de conversas",async()=>{
  let owned=false;
  await browserTest("chat",`import {WhatsAppConversationsTab} from "./src/pages/whatsapp-seller/WhatsAppConversationsTab.tsx";
    function Screen(){const [id,set]=React.useState(null);return <WhatsAppConversationsTab apiBaseUrl={location.origin} context={{role:"SELLER",merchant_id:"local",user_id:"ana"}} ticketId={id} onSelectTicket={set} onCloseTicket={()=>set(null)}/>}`,async page=>{
    await page.route("**/support/whatsapp/conversations**",r=>{
      const url=new URL(r.request().url());
      if(url.pathname.endsWith("/claim")){owned=true;return r.fulfill({json:{}})}
      const ticket={id:"ticket",buyerMessage:owned?"Quero comprar":"Aguardando atendimento",status:owned?"in_progress":"open",createdAt:new Date().toISOString(),updatedAt:new Date().toISOString()};
      const binding={id:"b",ticketId:"ticket",mode:owned?"human":"waiting_human",assignedOperatorId:owned?"ana":null,epoch:1};
      return r.fulfill({json:url.pathname.endsWith("ticket")?{ticket,binding,channel:{enabled:true,status:"ACTIVE"},messages:[],sales:owned?{owner:"self",estimatedCents:1000}:null}:{data:[{...ticket,binding}],has_more:false}});
    });
  },async page=>{
    await page.getByText("Abrir conversa").first().click();
    await page.getByText("Assumir atendimento",{exact:true}).click();
    await page.getByText(/Comissão estimada/).waitFor();
    await page.getByText("Atendimento humano com você",{exact:true}).waitFor();
    await page.getByText(/Responsável comercial · Você/).waitFor();
    expect(owned).toBe(true);
    expect(await page.getByText(/Comissão estimada/).innerText()).toContain("10,00");
  });
},60000);
