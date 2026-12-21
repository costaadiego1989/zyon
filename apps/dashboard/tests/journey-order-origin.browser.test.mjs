import { test } from "node:test";
import assert from "node:assert/strict";
import { capture, checkWidth, expect, openPanel } from "./journey-browser.mjs";

const paidAt="2026-12-21T01:45:00Z";
const campaignId="summer";
const campaign={
  id:campaignId,remoteCampaignId:"100",remoteAccountId:"123",remoteAdSetId:"400",remoteAdIds:["500","501"],
  managed:true,createdByAgent:true,status:"active_unconfirmed",products:[],createdAt:paidAt,updatedAt:paidAt,
  draft:{name:"Verão",destination:"store",priority:"paid_sales",variantIds:[],budget:null,mediaIds:[],headline:"Verão",primaryText:"Coleção",country:"BR"},
};
const overview={
  campaigns:[campaign],proposals:[],executions:[],generations:[],media:[],metrics:[],recommendations:[],
  eligible:true,entitled:false,offer:{version:"1",monthlyPriceCents:14900,currency:"BRL",cadence:"monthly",monthlyImageCredits:30,
    extraImageCredits:10,extraImagePriceCents:3900,maxManagedCampaigns:5,commercialReady:true,unavailableReasons:[]},
  wallet:{monthlyAvailable:0,extraAvailable:0,reserved:0},subscription:null,
  connection:{status:"connected",epoch:1,account:{id:"123",name:"Loja"},page:{id:"234",name:"Loja"},
    dataset:{id:"345",name:"Loja"},accounts:[],pages:[],catalogs:[],datasets:[],whatsappNumbers:[],capabilities:{insights:true}},
};
function workspaceRow({since,until}) {
  return {campaign,group:"running",stateLabel:"Ativa na Meta",pendingProposalId:null,
    audience:{source:"verified",countries:["BR"],minimumAge:18,maximumAge:null,automatic:true,checkedAt:paidAt},
    actions:{pause:false,deleteDraft:false,archive:false,verifyRemote:false},
    metrics:{campaignId,since,until,updatedAt:paidAt,timezone:"America/Sao_Paulo",currency:"BRL",source:"meta_reported",
      attributionWindow:"7d_click",spendCents:1000,attributedPurchases:5,attributedRevenueCents:55000,confirmedRevenueCents:null,
      paidOrders:0,confirmedOrdersStatus:"unavailable",conversations:0,costPerPurchaseCents:null,roas:55,stale:false,notes:[],reach:300,linkClicks:30,impressions:600},
  };
}
const order={
  id:"paid-001",external_order_id:"LOJA-001",merchant_id:"loja",status:"paid",payment_method:"pix",currency:"BRL",
  total:12000,completed_at:paidAt,created_at:paidAt,customer:{full_name:"Cliente de teste"},cart:{items:[]},
};
function adOrigin(external) {
  const entry={
    precision:"ad",campaignId:external?"existing-900":campaignId,campaignName:external?"Campanha externa":"Verão",
    adSetId:"400",adSetName:"Sul",adId:"500",adName:"Anúncio A",
    roles:[{role:"entry",channel:"whatsapp",observedAt:"2026-12-18T14:20:00Z"}],
  };
  return {orderId:order.id,status:"identified",rule:"last_click_7d_v2",paidAt,signalStatus:"accepted",campaignId,
    origins:[entry,{...entry,campaignId,campaignName:"Verão",adId:"501",adName:"Verão",
      roles:[{role:"credit",channel:"storefront",observedAt:"2026-12-19T13:30:00Z"}]}]};
}
function sales(id,query) {
  const rows=[
    {adId:"501",adName:"Verão",paidOrders:1,confirmedRevenueCents:10000,refundedCents:2000,orderId:order.id},
    {adId:null,adName:null,paidOrders:1,confirmedRevenueCents:3000,refundedCents:0,orderId:"historic"},
  ].filter(row=>id===campaignId && (!query.adId || (row.adId??"unidentified")===query.adId));
  return {
    ...query,campaignId:id,status:"available",dateBasis:"paidAt",timezone:"America/Sao_Paulo",currency:"BRL",page:1,pages:1,pageSize:10,
    paidOrders:rows.length,confirmedRevenueCents:rows.reduce((n,r)=>n+r.confirmedRevenueCents,0),
    refundedCents:rows.reduce((n,r)=>n+r.refundedCents,0),updatedAt:paidAt,
    byAd:rows.map(({orderId,...row})=>({...row,currency:"BRL"})),
    orders:rows.map(row=>({orderId:row.orderId,paidAt,currency:"BRL",paidCents:row.confirmedRevenueCents+row.refundedCents,
      refundedCents:row.refundedCents,netRevenueCents:row.confirmedRevenueCents})),
  };
}

function visit(width, exercise, {staff=false,external=false}={}) {
  const state={fail:false};
  return openPanel({width,tab:"shipments",staff,respond(path,query) {
    if(path==="/orders") return {json:{data:[
      {...order,id:"historic",external_order_id:order.id,total:3000},order,
    ],next_cursor:null}};
    if(path==="/orders/"+order.id) return {json:{...order,timeline:[],paid_at:paidAt}};
    if(path==="/meta-ads-agent/orders/"+order.id+"/ad-origin") return {json:adOrigin(external)};
    if(path==="/meta-ads-agent") return {json:overview};
    if(path==="/meta-ads-agent/campaign-workspace") return {json:{
      items:[workspaceRow(query)],total:1,counts:{all:1,running:1},query,page:1,pages:1,pageSize:10,asOf:paidAt,
    }};
    if(path==="/meta-ads-agent/campaign-workspace/"+campaignId) return {json:workspaceRow(query)};
    const match=path.match(/^\/meta-ads-agent\/campaigns\/(summer|existing-900)\/sales$/);
    if(match) return state.fail?{status:503,json:{}}:{json:sales(match[1],query)};
  }},async(page,requests)=>{
    await page.getByRole("button",{name:"Todos",exact:true}).click();
    const row=page.getByRole("button",{name:/Ver pedido LOJA-001/});
    await row.focus();
    await row.press("Enter");
    await expect(page.getByRole("dialog")).toContainText("Pedido LOJA-001");
    await exercise(page,requests,state);
  });
}
const origin = page => page.getByRole("region",{name:"Origem da venda"});
const link = (page,name)=>origin(page).getByRole("article",{name,exact:true}).getByRole("link",{name:"Ver campanha"});
const lastRead = requests=>requests.filter(url=>url.pathname.endsWith("/sales")).at(-1);

test("Zyon_ORD_10",async()=>{
  for(const width of [360,1280]) {
    await visit(width,async(page,requests)=>{
      await expect(origin(page)).toContainText("Anúncio A");
      await expect(origin(page)).toContainText("Verão · ID 501");
      await checkWidth(page,width,".order-ad-origin a");
      await capture(page,"journey-P7-origin");
      await link(page,"Entrada").click();
      await expect(page.locator(".ads-detail__heading")).toContainText("Verão");
      await expect(page.locator(".ads-sales__filter")).toContainText("500");
      await expect(page.locator(".ads-sales")).toContainText("Compras pagas0");
      assert.equal(lastRead(requests).searchParams.get("adId"),"500");
      assert.equal(lastRead(requests).pathname,"/v1/meta-ads-agent/campaigns/summer/sales");
      assert.equal(new URL(page.url()).searchParams.get("adStore"),"loja");
      await page.getByRole("button",{name:"Todos os anúncios"}).click();
      await expect(page.locator(".ads-sales__groups")).toContainText("Anúncio não identificado");
      await expect(page.locator(".ads-sales__groups")).toContainText("100,00");
      await expect(page.locator(".ads-sales__groups")).not.toContainText("Anúncio A");
    });
    await visit(width,async(page,requests)=>{
      await link(page,"Entrada").click();
      await expect(page.locator(".ads-sales__filter")).toContainText("500");
      await expect(page.locator(".ads-sales")).toContainText("Compras pagas0");
      assert.equal(lastRead(requests).pathname,"/v1/meta-ads-agent/campaigns/existing-900/sales");
      assert.ok(!requests.some(r=>r.pathname.includes("/campaign-workspace/existing-")));
      await expect(page.locator(".ads-sales")).toBeVisible();
      await checkWidth(page,width,".ads-sales button");
      await page.getByRole("button",{name:"Voltar às campanhas",exact:true}).click();
      await expect(page.getByRole("button",{name:"Ver campanha Verão"})).toBeVisible();
      assert.ok(!requests.some(r=>r.pathname.includes("/campaign-workspace/existing-")));
    },{external:true});
  }
});

test("Zyon_REV_02",async()=>{
  for(const width of [360,1280]) await visit(width,async(page,requests,state)=>{
    state.fail=true;
    await link(page,"Crédito da venda").click();
    await expect(page.locator(".ads-sales")).toContainText("Vendas confirmadas indisponíveis");
    state.fail=false;
    await page.getByRole("button",{name:"Consultar vendas novamente"}).click();
    await expect(page.locator(".ads-sales__filter")).toContainText("501");
    await expect(page.locator(".ads-sales__groups")).toContainText("100,00");
    await expect(page.locator(".ads-sales")).not.toContainText("550,00");
    await expect(page.locator(".ads-detail__performance")).toContainText("550,00");
    await expect(page.locator(".ads-sales__groups")).not.toContainText("Anúncio não identificado");
    const group=page.getByRole("button",{name:"Ver pedidos do anúncio 501 em BRL"});
    await expect(page.locator(".ads-sales").getByRole("button",{name:/^Ver pedidos/})).toHaveCount(1);
    await group.scrollIntoViewIfNeeded();
    await checkWidth(page,width,".ads-sales button");
    await capture(page,"journey-P7-sales");
    await group.click();
    await expect(page.locator(".ads-sales__orders tbody tr")).toHaveCount(1);
    const query=lastRead(requests).searchParams;
    assert.equal(query.get("adId"),"501");
    assert.equal(query.get("currency"),"BRL");
    assert.ok(query.get("since")<="2026-12-20" && query.get("until")>="2026-12-20");
    await expect(page.locator(".ads-sales__orders")).toContainText(/20\/12\/2026.*120,00.*20,00.*100,00/);
    await expect(page.locator(".ads-sales__orders")).not.toContainText("historic");
    const back=page.getByRole("link",{name:"Ver pedido paid-001"});
    await back.scrollIntoViewIfNeeded();
    await capture(page,"journey-P7-orders");
    await back.click();
    await expect(page.getByRole("dialog")).toContainText("Pedido LOJA-001");
    await expect(link(page,"Crédito da venda")).toBeVisible();
    await expect(origin(page)).toContainText("Verão · ID 501");
    assert.equal(requests.filter(r=>r.pathname.endsWith("/paid-001/ad-origin")).length,2);
    assert.ok(!requests.some(r=>r.pathname.endsWith("/historic/ad-origin")));
  });
});

test("Zyon_SAFE_02",async()=>{
  for(const width of [360,1280]) await visit(width,async(page,requests)=>{
    const panel=page.getByRole("dialog");
    await expect(panel).toContainText("Status atual");
    await expect(panel).toContainText("120,00");
    await expect(panel).not.toContainText(/500|501|Verão|Anúncio A|Ver campanha/);
    await expect(origin(page)).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await page.getByRole("button",{name:/Ver pedido LOJA-001/}).click();
    await expect(panel).toContainText("Status atual");
    assert.ok(requests.some(r=>r.pathname.endsWith("/orders/paid-001")));
    assert.ok(!requests.some(r=>r.pathname.includes("/meta-ads-agent/orders/")));
    await page.goto(new URL("/?staff=1&adStore=loja&adCampaign=summer&adId=501#meta-ads-agent",page.url()).href);
    await expect(page.locator(".merchant-console")).toBeVisible();
    await expect(page.locator(".ads-sales")).toHaveCount(0);
    assert.ok(!requests.some(r=>r.pathname.includes("/meta-ads-agent/campaigns/")));
  },{staff:true});
});

async function ordersReport(rows, exercise) {
  for (const width of [360,1280]) await openPanel({width,tab:"shipments",respond(path) {
    if(path==="/orders") return {json:{data:rows,next_cursor:null}};
  }},async page=>{
    await page.getByRole("button",{name:"Todos",exact:true}).click();
    await exercise(page,page.locator(".stat-card-group"));
  });
}

test("Orders report uses the approval day in Brasilia for a late payment",async()=>{
  await ordersReport([{...order,completed_at:"2026-12-18T13:00:00Z",paid_at:"2026-12-20T02:59:59Z"}],async(page,stats)=>{
    await expect(stats).toContainText("120,00");
    const from=page.getByLabel("Data inicial"),to=page.getByLabel("Data final");
    await from.fill("2026-12-18");
    await to.fill("2026-12-18");
    await expect(stats).not.toContainText("120,00");
    await to.fill("2026-12-19");
    await from.fill("2026-12-19");
    await expect(stats).toContainText("120,00");
    await expect(page.getByText(/data de confirmação do pagamento.*Brasília/i)).toBeVisible();
  });
});

test("Orders report keeps revenue and averages in their own currencies",async()=>{
  const usd={...order,id:"dollars",currency:"USD",total:1700};
  await ordersReport([order,usd],async(_page,stats)=>{
    await expect(stats).toContainText(/US\$\s*17,00/);
    await expect(stats).toContainText(/R\$\s*120,00/);
    await expect(stats).not.toContainText(/137,00|68,50/);
  });
  await ordersReport([usd],async(_page,stats)=>{
    await expect(stats).toContainText(/ReceitaUS\$\s*17,00/);
    await expect(stats).toContainText(/Ticket MédioUS\$\s*17,00/);
  });
});
