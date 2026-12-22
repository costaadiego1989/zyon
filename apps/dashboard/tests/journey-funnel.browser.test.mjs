import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { capture, checkWidth, expect, openPanel } from "./journey-browser.mjs";

const period = { from:"2026-12-01T03:00:00Z", to:"2026-12-03T02:59:59Z" };
const origins = [
  { campaignId:"summer", campaignName:"Verão", adId:"500", adName:"Anúncio A" },
  { campaignId:"summer", campaignName:"Verão", adId:"501", adName:"Verão" },
  { campaignId:"old", campaignName:"Natal", adId:null, adName:null },
];
const stages = [
  ["entry","Entrada"],["product_viewed","Produto consultado"],["cart_added","Adição ao carrinho"],
  ["checkout_started","Checkout iniciado"],["payment_selected","Pagamento selecionado"],["payment_confirmed","Pagamento confirmado"],
];
// A WhatsApp purchase continued in the store counts once. A support-only chat
// has no commercial entry. Two independent store visits did not convert.
const rows = [
  {channel:"whatsapp",campaignId:"summer",adId:"500",paid:1,cart:0},
  {channel:"storefront",campaignId:"summer",adId:"501",paid:0,cart:1},
  {channel:"storefront",campaignId:"old",adId:null,paid:0,cart:0},
];
function report(filters, staff) {
  const population = rows.filter(row => (!filters.channel || filters.channel==="all" || row.channel===filters.channel)
    && (!filters.campaignId || filters.campaignId===row.campaignId) && (!filters.adId || filters.adId===row.adId));
  const total = population.length, paid=population.filter(r => r.paid).length, cart=population.filter(r => r.cart).length;
  const metric = (totalJourneys, checkout = false) => ({
    totalJourneys, convertedJourneys:paid, paidOrders:paid, windowHours:168, partial:false,
    conversionPercent:totalJourneys ? 100*paid/totalJourneys : null,
    steps:stages.map(([name,label],index)=>{
      const count=[total,total,cart,paid,paid,paid][index];
      return {name,label,count,percentage:totalJourneys ? 100*count/totalJourneys : null};
    }).slice(checkout ? 3 : 0), transitions:[], bottleneck:null,
  });
  const segment = {
    ...metric(total), checkout:metric(paid,true), channels:{storefront:total-paid,whatsapp:paid,unknown:0},
    registrations:paid,registrationPercent:total ? 100*paid/total : null,
    abandonment:{inferredExits:cart,recoverableCarts:cart}, period,
  };
  return {
    ...segment, filters, adVerification:filters.adId==="500" ? "unavailable" : undefined, origins:staff ? undefined : origins,processedAt:period.to,timeZone:"America/Sao_Paulo",
    previous:filters.compare==="true" ? {...segment,totalJourneys:total+1,conversionPercent:100*paid/(total+1)} : undefined,
    breakdowns:filters.breakdown==="device" ? {mobile:segment} : {},
    coverage:{firstEntryAt:period.from,hasEarlierHistory:true,legacyPaths:{checkout:"/checkout/funnel/loja",storefront:"/storefront/funnel/loja"}},
  };
}
function visit(width, exercise, staff=false) {
  const state={ fail:false };
  return openPanel({tab:"funnel",width,staff,respond(path,filters) {
    if (path==="/checkout/funnel/loja/journeys") return state.fail ? {status:503,json:{}} : {json:report(filters,staff)};
    if (path==="/checkout/funnel/loja/journeys/sessions") {
      const sessions=rows.filter(r=> (!filters.adId || filters.adId===r.adId) && (!filters.campaignId || filters.campaignId===r.campaignId)
        && (filters.channel==="all" || filters.channel===r.channel)).map((r,i)=>({
          journeyId:"private-"+i,entryChannel:r.channel,campaignId:r.campaignId,adId:r.adId,stage:r.paid?"payment_confirmed":"entry",
          lastActivityAt:"2026-12-21T12:15:00Z",abandonmentScore:null,
        }));
      return {json:{sessions,total:sessions.length,page:1,pageSize:10,filters,
        window:{minutes:30,from:"2026-12-21T12:00:00Z",to:"2026-12-21T12:30:00Z"}}};
    }
    if (path==="/storefront/funnel/loja") return {json:{period,totalSessions:12,steps:[],transitions:[],overallConversion:50,bottleneck:null}};
  }}, (page,requests)=>exercise(page,requests,state));
}
const channel = page=> page.getByLabel("Canal de entrada",{exact:true});
const campaign = page=> page.getByLabel("Campanha de entrada",{exact:true});
const ad = page=> page.getByLabel("Anúncio de entrada",{exact:true});
const stage = (page,name)=>page.locator('[data-funnel-stage="'+name+'"] strong');
const button = (page,name)=>page.getByRole("button",{name,exact:true});
const last = (requests,suffix="/journeys")=>requests.filter(r=>r.pathname.endsWith(suffix)).at(-1).searchParams;
async function selectAd(page,id) {
  await campaign(page).selectOption("summer");
  await ad(page).selectOption(id);
}
test("Zyon_FUN_01", async () => {
  for (const width of [360,1280]) await visit(width,async(page,requests)=>{
    await expect(stage(page,"entry")).toHaveText("3");
    await expect(stage(page,"payment_confirmed")).toHaveText("1");
    await expect(page.locator(".stat-card-group")).toContainText("33,3%");
    await button(page,"30 dias").click();
    await channel(page).selectOption("storefront");
    await expect(stage(page,"entry")).toHaveText("2");
    await channel(page).selectOption("whatsapp");
    await expect(stage(page,"entry")).toHaveText("1");
    await expect(stage(page,"cart_added")).toHaveText("0");
    await expect(stage(page,"payment_confirmed")).toHaveText("1");
    await page.getByRole("tab",{name:"Checkout",exact:true}).click();
    await expect(stage(page,"entry")).toHaveCount(0);
    await expect(stage(page,"checkout_started")).toHaveText("1");
    await expect(channel(page)).toHaveValue("whatsapp");
    assert.equal(last(requests).get("period"),"30d");
    await page.keyboard.press("ArrowLeft");
    await expect(stage(page,"entry")).toHaveText("1");
    await channel(page).selectOption("all");
    await expect(stage(page,"entry")).toHaveText("3");
    await button(page,"Consultar histórico").click();
    await expect(page.locator(".funnel-history")).toContainText("12");
    assert.equal(last(requests,"/storefront/funnel/loja").get("period"),"30d");
    await button(page,"Fechar histórico").click();
    await expect(button(page,"30 dias")).toHaveAttribute("aria-pressed","true");
  });
});
test("Zyon_FUN_12", async () => {
  for (const width of [360,1280]) await visit(width,async(page,requests)=>{
    await page.getByLabel("Segmentar resultados").selectOption("device");
    await page.getByLabel("Comparar com o período anterior").check();
    await selectAd(page,"500");
    await expect(stage(page,"entry")).toHaveText("1");
    await expect(page.locator(".fnl-breakdown-card")).toContainText("100%");
    await expect(page.locator(".journey-window")).toContainText("50%");
    await expect(page.locator(".journey-diagnosis")).toContainText("Carrinhos recuperáveis0");
    await ad(page).selectOption("501");
    await expect(stage(page,"cart_added")).toHaveText("1");
    await expect(page.locator(".fnl-breakdown-card")).toContainText("Celular");
    await expect(page.locator(".fnl-breakdown-card")).toContainText("0%");
    await expect(page.locator(".fnl-breakdown-card")).not.toContainText("100%");
    await expect(page.locator(".journey-diagnosis")).toContainText("Carrinhos recuperáveis1");
    await expect(page.locator(".journey-window")).not.toContainText("50%");
    assert.equal(last(requests).get("compare"),"true");
    const download = page.waitForEvent("download");
    await button(page,"Exportar CSV").click();
    const csv = await readFile(await (await download).path(),"utf8");
    assert.match(csv,/"Adição ao carrinho","1".*"summer","501"/);
    assert.match(csv,/"Pagamento confirmado","0"/);
    assert.doesNotMatch(csv,/"500"/);
  });
});
test("Zyon_FUN_13",async()=>{
  for(const width of [360,1280]) await visit(width,async(page,requests)=>{
    await page.getByLabel("Data inicial").fill("2026-12-01");
    await page.getByLabel("Data final").fill("2026-12-02");
    await channel(page).selectOption("whatsapp");
    await selectAd(page,"500");
    const activity=page.getByRole("region",{name:"Sessões ativas"});
    await expect(activity.locator("tbody tr")).toHaveCount(1);
    await expect(activity).toContainText("09:00 a 09:30");
    await expect(activity).toContainText("WhatsApp");
    await expect(activity).not.toContainText("Storefront");
    await expect(stage(page,"entry")).toHaveText("1");
    assert.deepEqual(Object.fromEntries(last(requests,"/sessions")),{channel:"whatsapp",campaignId:"summer",adId:"500",page:"1",pageSize:"10"});
    assert.equal(last(requests).get("from"),"2026-12-01");
    await ad(page).selectOption("501");
    await expect(activity).toContainText("Nenhuma sessão");
    await expect(activity).not.toContainText("WhatsApp");
    await expect(page.locator(".stat-card-group")).toContainText("Nenhuma jornada");
  });
});
test("Zyon_ADS_09",async()=>{
  for(const width of [360,1280]) await visit(width,async(page,requests)=>{
    const activity=page.getByRole("region",{name:"Atividade recente"});
    const entries=activity.locator("tbody tr");
    await expect(entries).toHaveCount(3);
    await expect(entries.nth(0)).toContainText(/Verão.*summer.*Anúncio A.*500/);
    await expect(entries.nth(1)).toContainText(/Storefront.*Verão.*summer.*Verão.*501/);
    await expect(entries.nth(2)).toContainText(/Natal.*old.*Anúncio não identificado/);
    await selectAd(page,"500");
    await expect(stage(page,"payment_confirmed")).toHaveText("1");
    await expect(ad(page).locator("option:checked")).toHaveText(/Anúncio A.*500/);
    await expect(page.locator(".funnel-results")).toContainText("Verificação de anúncios indisponível");
    assert.equal(last(requests).get("campaignId"),"summer");
    assert.equal(last(requests).get("adId"),"500");
    await campaign(page).selectOption("old");
    await expect(page.locator(".funnel-acquisition")).toContainText("Anúncio não identificado");
    await expect(page.locator(".funnel-results")).not.toContainText("Verificação de anúncios indisponível");
    await expect(stage(page,"payment_confirmed")).toHaveText("0");
    assert.equal(last(requests).has("adId"),false);
  });
});
test("Zyon_SAFE_08",async()=>{
  for(const width of [360,1280]) {
    await visit(width,async(page,requests,state)=>{
      await selectAd(page,"500");
      await expect(stage(page,"entry")).toHaveText("1");
      await checkWidth(page,width,".funnel-page :is(button,select,input)");
      await capture(page,"journey-P6-funnel");
      await page.locator(".stat-card-group").scrollIntoViewIfNeeded();
      await capture(page,"journey-P6-metrics");
      await page.locator(".journey-activity").scrollIntoViewIfNeeded();
      await capture(page,"journey-P6-activity");
      state.fail=true;
      await button(page,"90 dias").click();
      await expect(page.locator(".funnel-results")).toContainText("Não foi possível carregar o funil");
      await expect(button(page,"Exportar CSV")).toBeDisabled();
      await expect(stage(page,"entry")).toHaveCount(0);
      state.fail=false;
      await button(page,"Tentar novamente").click();
      await expect(stage(page,"entry")).toHaveText("1");
      await expect(ad(page)).toHaveValue("500");
      assert.equal(last(requests).get("period"),"90d");
    });
    await visit(width,async(page)=>{
      await expect(stage(page,"entry")).toHaveText("3");
      await expect(campaign(page)).toHaveCount(0);
      await expect(page.getByRole("region",{name:"Atividade recente"})).not.toContainText(/summer|501|Anúncio A|Origem publicitária/);
      await expect(page.locator(".funnel-page")).not.toContainText("Verão");
    },true);
  }
});
