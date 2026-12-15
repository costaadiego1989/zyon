import {test,expect} from "./dashboard-local";
const selectors={modules:".cashback-overview",team:".filter-toolbar",disputes:".filter-toolbar",customers:".period-filter",conversations:".filter-toolbar",finance:".period-filter",support:".period-filter",domains:"form",negotiation:"form",cross:".cfg-editor-coupon select"};
test("UI-01 UI-03 UI-04 UI-05 dashboard widths and controls",async({page})=>{
 const errors:string[]=[];page.on("pageerror",error=>errors.push(error.message));
 for(const [view,selector] of Object.entries(selectors)){
  await page.goto("/e2e/dashboard.html?"+view);
  await expect(page.locator(selector).first(),view).toBeVisible({timeout:12000});
  for(const width of [320,390,768,1024,1366,1440,1920]){
   await page.setViewportSize({width,height:900});
   const metrics=await page.evaluate(()=>{
    const rect=(el:Element)=>el.getBoundingClientRect();
    const bar=document.querySelector(".filter-toolbar")??document.querySelector(".period-filter");
    const search=bar?.querySelector("input[type=search]");
    const reference=rect(document.querySelector("[data-testid=baseline] button")!).height;
    return {overflow:document.documentElement.scrollWidth-innerWidth,
     offset:bar&&search?Math.abs(rect(bar).right-rect(search).right):0,
     heights:[...document.querySelectorAll("button")].filter(b=>["Atualizar","Exportar CSV"].includes(b.innerText.trim())).map(b=>rect(b).height-reference)};
   });
   if(metrics.overflow>1)console.log(view,width,await page.evaluate(()=>[...document.querySelectorAll("main *")].filter(el=>el.getBoundingClientRect().right>innerWidth).map(el=>el.className).slice(0,5)));
   const label=view+" "+width;
   expect.soft(metrics.overflow,label+" overflow").toBeLessThanOrEqual(1);
   expect.soft(errors).toEqual([]);
   if(width>=1024)expect.soft(metrics.offset,label+" search").toBeLessThanOrEqual(2);
   if(view==="finance"||view==="support")expect.soft(metrics.heights,label+" buttons").toContain(0);
   if(view==="customers"||view==="disputes")await expect(page.locator(".period-filter input[type=date]")).toHaveCount(2);
  }
 }
});
