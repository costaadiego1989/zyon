const test = require('node:test');
const assert = require('node:assert/strict');
const { render } = require('./conversion-browser.cjs');
test('T24-um incentivo, avaliação pública, condições e pagamento independente',async t=>{
 const view={review:{text:'Gostei do acabamento'},payment:['Pix à vista'],action:{kind:'coupon',code:'VERAO',benefit:'10%',offerId:'abc'}};
 const page=await render(t,'ConversionPanel',{view},['ConversionBenefits','ConversionPromotion']);
 for(const width of [360,768,1440]){
   await page.setViewportSize({width,height:720});
   assert.equal(await page.getByText('Aplicar').count(),1);
   assert.match(await page.innerText('body'),/Gostei do acabamento/);
   assert.match(await page.innerText('body'),/Pix à vista/);
   assert.equal(await page.evaluate(()=>document.body.scrollWidth<=innerWidth),true);
 }
 for(const data of [{},{view:undefined}]){
   await page.evaluate(props=>show(props),data);
   assert.equal(await page.getByText('Aplicar').count(),0);
   await page.getByText('Pagar').click();
 }
});

test("T28-C42-nome do produto avaliado",async t=>{
 const page=await render(t,"ConversionPanel",{view:{review:{productName:"Livro",text:"Gostei"}}},["ConversionBenefits","ConversionPromotion"]);
 assert.match(await page.innerText("blockquote"),/Livro/);
});
