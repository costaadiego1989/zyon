const {render}=require("./conversion-browser.cjs");
const test=require("node:test");
const assert=require("node:assert/strict");
test("T34-hidden and rerendered promotions count once on actual visibility",async t=>{
 const page=await render(t,"ConversionPromotion",{action:{kind:"coupon",offerId:"hidden",code:"ABC",benefit:"5%"}},["ConversionBenefits"]);
 await page.evaluate(()=>{
  window.views=[];
  document.querySelector("#root").style.marginTop="1800px";
  window.offer={action:{kind:"coupon",offerId:"new",code:"DEF",benefit:"5%"},expose:a=>views.push(a.offerId)};
  show(offer);
 });
 await page.clock.runFor(200);
 assert.deepEqual(await page.evaluate(()=>views),[]);
 await page.getByText("Aplicar").scrollIntoViewIfNeeded();
 await page.waitForFunction(()=>views.length>0,undefined,{polling:50});
 await page.evaluate(()=>show({...offer,action:{...offer.action}}));
 await page.clock.runFor(200);
 assert.deepEqual(await page.evaluate(()=>views),["new"]);
});
