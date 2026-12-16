import {test,expect} from "./dashboard-local";
const selectors={modules:".cashback-overview",team:".filter-toolbar",disputes:".filter-toolbar",customers:".period-filter",conversations:".filter-toolbar",finance:".period-filter",support:".period-filter",domains:"form",negotiation:"form",cross:".cfg-editor-coupon select"};
test("UI-01 UI-03 UI-04 UI-05 XSL-01 DOM-02 dashboard widths and controls",async({page})=>{
 const errors:string[]=[];page.on("pageerror",error=>errors.push(error.message));
 for(const [view,selector] of Object.entries(selectors)){
  await page.goto("/e2e/dashboard.html?"+view);
  await expect(page.locator(selector).first(),view).toBeVisible({timeout:12000});
  if(view==="domains"){
   const guide=page.locator("details.setup-guide");
   await guide.locator("summary").click();
   await expect(guide.locator("ol")).toBeHidden();
   await guide.locator("summary").click();
   await expect(guide.getByText("Configure o CNAME e o TXT")).toBeVisible();
   await expect(page.getByRole("button",{name:"Adicionar domínio"})).toBeVisible();
  }
  for(const width of [320,390,768,1024,1366,1440,1920]){
   await page.setViewportSize({width,height:900});
   if(process.env.DASHBOARD_CAPTURES && [390,1366].includes(width)){
    await page.screenshot({path:process.env.DASHBOARD_CAPTURES+"/"+view+"-"+width+".png",fullPage:true,animations:"disabled"});
   }
   if(view==="cross"){
    const gap=await page.locator(".cross-sell-editor").evaluate(el=>el.parentElement!.clientWidth-el.getBoundingClientRect().width);
    expect.soft(Math.abs(gap),"XSL-01 "+width).toBeLessThanOrEqual(1);
   }
   const metrics=await page.evaluate(()=>{
    const rect=(el:Element)=>el.getBoundingClientRect();
    const bar=document.querySelector(".filter-toolbar")??document.querySelector(".period-filter");
    const search=bar?.querySelector("input[type=search]");
    const controls=Array.from(document.querySelectorAll(".conversations-page .filter-toolbar :is(button,select,input)")).map(rect);
    const unfinished=controls.some((r,i)=>!controls.slice(i+1).some(next=>Math.abs(next.top-r.top)<6) && bar && Math.abs(r.right-rect(bar).right)>2);
    const first=bar?.querySelector("button,select");
    const reference=rect(document.querySelector("[data-testid=baseline] button")!).height;
    return {unfinished,overflow:document.documentElement.scrollWidth-innerWidth,
     tabsClipped:Array.from(document.querySelectorAll(".filter-toolbar .tab-bar")).some(t=>t.scrollWidth>t.clientWidth+1),
     start:bar&&first?Math.abs(rect(bar).left-rect(first).left):0,
     offset:bar&&search?Math.abs(rect(bar).right-rect(search).right):0,
     heights:Array.from(document.querySelectorAll("button")).filter(b=>["Atualizar","Exportar CSV"].includes(b.innerText.trim())).map(b=>rect(b).height-reference)};
   });
   if(metrics.overflow>1)console.log(view,width,await page.evaluate(()=>Array.from(document.querySelectorAll("main *")).filter(el=>el.getBoundingClientRect().right>innerWidth).map(el=>el.className).slice(0,5)));
   const label=view+" "+width;
   expect.soft(metrics.unfinished,label+" incomplete filter row").toBe(false);
   expect.soft(metrics.tabsClipped,label+" filter tabs").toBe(false);
   expect.soft(metrics.overflow,label+" overflow").toBeLessThanOrEqual(1);
   expect.soft(errors).toEqual([]);
   if(["customers","team","conversations","disputes"].includes(view))expect.soft(metrics.start,label+" first control").toBeLessThanOrEqual(2);
   if(width>=1024)expect.soft(metrics.offset,label+" search").toBeLessThanOrEqual(2);
   if(view==="finance"||view==="support")expect.soft(metrics.heights,label+" buttons").toContain(0);
   if(view==="customers"||view==="disputes")await expect(page.locator(".period-filter input[type=date]")).toHaveCount(2);
  }
 }
});

test("Finance overview uses the same panel headings on mobile and desktop", async ({page}) => {
  const period = {from:"2026-11-01",to:"2026-11-30",time_zone:"America/Sao_Paulo"};
  const series = {period,net_brl:120,series:[{date:period.from,net_brl:120}]};
  await page.route("**/dashboard/finance/summary?*", route => route.fulfill({json:{
    period, currency:"BRL", generated_at:"2026-11-30T21:00:00Z",
    metrics:{completed_orders_gross_brl:120,completed_orders:1,average_completed_order_value_brl:120,refunds_confirmed_brl:0},
    series:[],payment_methods:[],scope_note:"Dados locais",
    comparison:{current:series,previous:series,change_brl:0,change_percent:0},
  }}));
  await page.goto("/e2e/dashboard.html?finance");
  const headings = page.locator(".finance-page__panel-header h2");
  await expect(page.locator(".finance-insights .finance-page__panel-header")).toHaveCount(3);
  await expect(page.getByText("Dados locais", {exact:true})).toHaveCount(0);
  for (const width of [390, 1280]) {
    await page.setViewportSize({width,height:850});
    const styles = await headings.evaluateAll(nodes => nodes.map(node => {
      const css = getComputedStyle(node);
      const panel = node.closest(".panel")!;
      return [css.font, css.letterSpacing, css.color, node.getBoundingClientRect().left - panel.getBoundingClientRect().left];
    }));
    expect(styles.length).toBeGreaterThan(3);
    for (const style of styles.slice(0, 3)) expect(style).toEqual(styles[3]);
    expect(await page.locator(".finance-insights").evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  }
});
