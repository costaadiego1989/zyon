const test = require('node:test');
const assert = require('node:assert/strict');
const { render } = require('./conversion-browser.cjs');
test('T23-recusa e aceite vinculados à oferta e clique duplo',async t=>{
 const action={kind:'complement',name:'Capa',priceCents:2000,offerId:'abc',revision:'5'};
 const page=await render(t,'ConversionPromotion',{action},['ConversionBenefits']);
 await page.getByText('Agora não').click();
 await page.evaluate(a=>show({action:a}),{...action,offerId:'def'});
 await page.getByText('Adicionar').evaluate(btn=>{btn.click();btn.click()});
 assert.deepEqual(await page.evaluate(()=>responses),[[action,'decline'],[{...action,offerId:'def'},'accept']]);
});
