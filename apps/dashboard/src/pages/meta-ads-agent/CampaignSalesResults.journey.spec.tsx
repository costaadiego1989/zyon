// @vitest-environment jsdom
import { afterEach, expect, test, vi } from "vitest";
import type { MetaAdsMetrics } from "@zyon/shared-types";
import { CampaignSalesResults } from "./CampaignSalesResults.js";
import { ui } from "./test-helpers.js";

let screen: ReturnType<typeof ui>;
afterEach(() => screen.close());
const dates={ since:"2026-12-18",until:"2026-12-20" };
const b={currency:"BRL",adId:"501",adName:"Anúncio B",paidOrders:1,confirmedRevenueCents:10000,refundedCents:2000};
const other={...b,adId:null,adName:null,confirmedRevenueCents:3000,refundedCents:0};
const total={currency:"BRL",paidOrders:2,confirmedRevenueCents:13000,refundedCents:2000};
const order={
  orderId:"pedido-B",paidAt:"2026-12-21T02:10:00Z",currency:"BRL",paidCents:12000,
  refundedCents:2000,netRevenueCents:10000,
};
function report() {
  return {
    campaignId:"summer",...dates,...total,page:1,pages:1,pageSize:10,status:"available",updatedAt:"2026-12-21T08:00:00Z",
    timezone:"America/Sao_Paulo",dateBasis:"paidAt",byAd:[b,other],byCurrency:[total],
    orders:[order,{...order,orderId:"historic",paidCents:3000,refundedCents:0,netRevenueCents:3000}],
  };
}
const props={
  ...dates,merchantId:"loja",campaignId:"summer",metrics:{
    ...dates,campaignId:"summer",currency:"BRL",attributedPurchases:6,
    attributedRevenueCents:90000,spendCents:4000,updatedAt:"2026-12-21T08:00:00Z",
  } as MetaAdsMetrics,
};
async function show(data:unknown=report()) {
  screen=ui();
  const api={campaignSales:vi.fn().mockResolvedValue(data)};
  await screen.render(<CampaignSalesResults {...props} api={api}/>);
  return api.campaignSales;
}
const text=(selector:string)=>screen.container.querySelector(selector)!.textContent!.replaceAll("\u00a0"," ");
const ads=()=>screen.container.querySelectorAll(".ads-sales__groups article");
test("Zyon_REV_01",async()=>{
  const read=await show();
  expect(text('[aria-label="Vendas na Zyon"]')).toContain("R$ 130,00");
  expect(ads()).toHaveLength(2);
  expect(ads()[0].textContent).toMatch(/Anúncio B.*501.*1 pedido.*100,00/);
  expect(ads()[1].textContent).toMatch(/Anúncio não identificado.*1 pedido.*30,00/);
  read.mockResolvedValue({...report(),...b,byAd:[b],byCurrency:[b],orders:[order]});
  await screen.click("Ver pedidos do anúncio 501 em BRL");
  expect(read.mock.calls.at(-1)).toEqual(["summer",{...dates,page:1,adId:"501",currency:"BRL"},expect.any(AbortSignal)]);
  expect(text(".ads-sales__orders")).toMatch(/pedido-B.*120,00.*20,00.*100,00/);
  expect(text(".ads-sales__orders")).not.toContain("historic");
  expect(text('[aria-label="Vendas na Zyon"]')).not.toContain("130,00");
  read.mockResolvedValue(report());
  await screen.click("Todos os anúncios");
  expect(ads()).toHaveLength(2);
  read.mockResolvedValue({...report(),...other,adId:"unidentified",byAd:[other],byCurrency:[other],orders:[report().orders[1]]});
  await screen.click("Ver pedidos sem anúncio identificado em BRL");
  expect(read.mock.calls.at(-1)?.[1]).toEqual({...dates,page:1,adId:"unidentified",currency:"BRL"});
  expect(text(".ads-sales__orders")).toContain("historic");
  expect(text(".ads-sales__orders")).not.toContain("pedido-B");
});
test("Zyon_REV_06",async()=>{
  await show();
  const zyon=text('[aria-label="Vendas na Zyon"]'), meta=text('[aria-label="Resultados da Meta"]');
  expect(zyon).toContain("Compras pagas2");
  expect(zyon).toContain("R$ 130,00");
  expect(zyon).not.toMatch(/900,00|1\.030,00/);
  expect(meta).toContain("Compras informadas6");
  expect(meta).toContain("R$ 900,00");
  expect(meta).toContain("não são somados");
});
test("Zyon_REV_07",async()=>{
  await show();
  expect(text(".ads-sales")).toMatch(/18\/12\/2026 a 20\/12\/2026/);
  expect(text(".ads-sales")).toMatch(/data do pagamento.*America\/Sao_Paulo/);
  expect(text(".ads-sales")).toMatch(/Funil.*entrada/);
  await screen.click("Ver pedidos");
  expect(text("tbody")).toMatch(/20\/12\/2026.*23:10/);
  expect(text("tbody")).not.toContain("21/12/2026");
});
test("separate currencies and incomplete verification cannot produce a fictitious sum",async()=>{
  const usd={...other,currency:"USD"};
  await show({...report(),byCurrency:[b,usd],byAd:[b,usd],currency:null,
    confirmedRevenueCents:null,refundedCents:null,adVerification:"unavailable"});
  const zyon=text('[aria-label="Vendas na Zyon"]');
  expect(zyon).toContain("R$ 100,00");
  expect(zyon).toContain("US$ 30,00");
  expect(zyon).not.toContain("130,00");
  expect(zyon).toContain("Verificação de anúncios indisponível");
  expect(text(".ads-sales__groups")).toContain("USD");
});
test("failed grouped read cannot retain the previous list or report zero and retries with its scope",async()=>{
  const read=await show();
  read.mockRejectedValueOnce(Error("offline"));
  await screen.click("Ver pedidos do anúncio 501 em BRL");
  expect(text('[aria-label="Vendas na Zyon"]')).toContain("indisponíveis");
  expect(text('[aria-label="Vendas na Zyon"]')).not.toMatch(/130,00|0,00|historic/);
  read.mockResolvedValue({...report(),...b,byAd:[b],byCurrency:[b],orders:[order]});
  await screen.click("Consultar vendas novamente");
  expect(read.mock.calls.at(-1)?.[1]).toEqual({...dates,page:1,adId:"501",currency:"BRL"});
  expect(text(".ads-sales__orders")).toContain("pedido-B");
});
