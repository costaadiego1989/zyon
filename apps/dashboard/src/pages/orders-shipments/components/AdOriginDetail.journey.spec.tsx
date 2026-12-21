// @vitest-environment jsdom
import type { MetaAdsOrderAdOrigin, MetaAdsOriginLine } from "@zyon/shared-types";
import { afterEach, expect, test, vi } from "vitest";
import { ui } from "../../meta-ads-agent/test-helpers.js";
import { AdOriginDetail } from "./AdOriginDetail.js";

let screen: ReturnType<typeof ui>;
afterEach(() => screen.close());
const entry: MetaAdsOriginLine = {
  precision:"ad", campaignId:"summer", campaignName:"Verão", adSetId:"405", adSetName:"Sul",
  adId:"500", adName:"Anúncio A", roles:[{role:"entry",channel:"whatsapp",observedAt:"2026-12-18T10:45:00Z"}],
};
const credit: MetaAdsOriginLine = {
  ...entry, adId:"501", adName:"Anúncio B", roles:[{role:"credit",channel:"storefront",observedAt:"2026-12-19T12:10:00Z"}],
};
function origin(extra: Partial<MetaAdsOrderAdOrigin> = {}): MetaAdsOrderAdOrigin {
  return {
    orderId:"pedido",status:"identified",origins:[entry,credit],rule:"last_click_7d_v2",
    campaignId:"summer",campaignName:"Verão",source:"store",observedAt:credit.roles[0].observedAt,
    paidAt:"2026-12-20T15:30:00Z",frozenAt:"2026-12-20T15:30:01Z",signalStatus:"accepted",...extra,
  };
}
async function show(data=origin()) {
  screen=ui();
  const api={orderAdOrigin:vi.fn().mockResolvedValue(data)};
  const render=(id:string)=>screen.render(<AdOriginDetail api={api} merchantId="loja" orderId={id}/>);
  await render("pedido");
  return {api,render};
}
const lines=()=>Array.from(screen.container.querySelectorAll("article"));
test("Zyon_ORD_01",async()=>{
  await show();
  expect(lines()).toHaveLength(2);
  expect(lines()[0].textContent).toMatch(/Entrada.*Anúncio A/);
  expect(lines()[0].textContent).not.toContain("Anúncio B");
  expect(lines()[1].textContent).toMatch(/Crédito da venda.*Anúncio B/);
  expect(lines()[1].textContent).not.toContain("Anúncio A");
  for(const [i,id] of ["500","501"].entries()){
    const url=new URL(lines()[i].querySelector("a")!.href);
    expect(url.searchParams.get("adStore")).toBe("loja");
    expect(url.searchParams.get("adCampaign")).toBe("summer");
    expect(url.searchParams.get("adId")).toBe(id);
    expect(url.searchParams.get("adPaymentDay")).toBe("2026-12-20");
  }
});
test("Zyon_ORD_02",async()=>{
  await show();
  expect(lines()[0].textContent).toMatch(/WhatsApp.*18\/12\/2026.*07:45/);
  expect(lines()[1].textContent).toMatch(/Storefront.*19\/12\/2026.*09:10/);
  for(const [i,name] of ["Anúncio A","Anúncio B"].entries()){
    const text=lines()[i].textContent;
    for(const field of ["Verão","Sul","405",name,String(500+i)]) expect(text).toContain(field);
  }
  expect(screen.container.textContent).toMatch(/Pagamento.*20\/12\/2026.*12:30/);
  expect(screen.container.textContent).toMatch(/Último anúncio clicado nos 7 dias antes do pagamento/);
  expect(screen.container.textContent).toContain("Brasília");
});
test("Zyon_ORD_03",async()=>{
  await show(origin({origins:[{...entry,roles:[...entry.roles,...credit.roles]}]}));
  expect(lines()).toHaveLength(1);
  expect(lines()[0].textContent?.match(/Anúncio A/g)).toHaveLength(1);
  for(const text of ["Entrada","Crédito da venda","07:45","09:10","Storefront","WhatsApp"]) {
    expect(lines()[0].textContent).toContain(text);
  }
});
test("Zyon_ORD_06",async()=>{
  await show(origin({status:"unidentified",campaignId:null,campaignName:null,origins:[entry]}));
  expect(screen.container.textContent).toContain("Origem não identificada");
  expect(screen.container.textContent).not.toMatch(/orgânica|orgânico/);
  expect(lines()[0].textContent).toContain("Anúncio A");
  expect(lines()[0].textContent).not.toContain("Crédito da venda");
});
test("Zyon_ORD_07",async()=>{
  await show(origin({status:"unpaid",paidAt:null,origins:[]}));
  expect(screen.container.textContent).toMatch(/Aguardando pagamento.*crédito da venda/);
  expect(screen.container.textContent).not.toMatch(/Origem não identificada|Ver campanha/);
});
test("Zyon_SAFE_05",async()=>{
  const {api,render}=await show(origin({status:"unavailable",origins:[]}));
  const stale=screen.container.querySelector("button")!;
  api.orderAdOrigin.mockRejectedValueOnce(Error("offline")).mockResolvedValueOnce(origin({orderId:"outro",origins:[credit]}));
  await render("outro");
  stale.click();
  expect(screen.container.textContent).toContain("Não foi possível consultar");
  await screen.click("Consultar origem novamente");
  expect(api.orderAdOrigin.mock.calls.map(call=>call[0])).toEqual(["pedido","outro","outro"]);
  expect(screen.container.textContent).toContain("Anúncio B");
  expect(screen.container.textContent).not.toContain("Anúncio A");
});
test("partial evidence, missing names and enrichment failures keep the confirmed facts",async()=>{
  await show(origin({adVerification:"unavailable",origins:[{...entry,adName:null},{
    ...credit,precision:"campaign",adId:null,adName:null,adSetId:null,adSetName:null,
  }]}));
  expect(screen.container.textContent).toContain("Verificação de anúncios indisponível");
  expect(lines()[0].textContent).toMatch(/Nome indisponível.*500/);
  expect(lines()[1].textContent).toContain("Anúncio não identificado");
  expect(lines()[1].textContent).toMatch(/Conjunto.*Não informado/);
  expect(lines()[1].querySelector("a")!.href).toContain("adId=unidentified");
});
test("processing is separate from unpaid or unavailable",async()=>{
  await show(origin({status:"processing",origins:[],adVerification:"pending"}));
  expect(screen.container.textContent).toContain("Verificação de anúncios em andamento");
  expect(screen.container.textContent).not.toMatch(/Aguardando pagamento|Origem não identificada|Ver campanha/);
});
