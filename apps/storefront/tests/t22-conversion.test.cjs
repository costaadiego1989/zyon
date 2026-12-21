const test = require('node:test');
const assert = require('node:assert/strict');
const { render } = require('./conversion-browser.cjs');
const action={kind:'coupon',code:'VERAO',benefit:'10% de desconto',expiresAt:'2026-01-01T00:00:06Z',offerId:'abc',revision:'5'};
const open=t=>render(t,'ConversionPromotion',{action,countdown:true},['ConversionBenefits']);
test('T22-C38-aplica somente por gesto',async t=>{
 const page=await open(t);
 assert.match(await page.innerText('body'),/10% de desconto/);
 assert.match(await page.innerText('body'),/VERAO/);
 assert.deepEqual(await page.evaluate(()=>responses),[]);
 await page.getByRole('button',{name:'Aplicar'}).click();
 assert.deepEqual(await page.evaluate(()=>responses),[[action,'accept']]);
});
test('T22-C40-contagem usa o prazo da oferta',async t=>{
 const page=await open(t);
 assert.match(await page.innerText('body'),/00:05/);
 await page.clock.runFor(2000);
 await page.getByText(/00:03/).waitFor();
});
test('T22-C41-vencimento preserva pagamento',async t=>{
 const page=await open(t);
 await page.clock.runFor(5000);
 await page.getByText(/VERAO/).waitFor({state:'hidden'});
 assert.equal(await page.getByText('Aplicar').count(),0);
 await page.getByText('Pagar').click();
 assert.deepEqual(await page.evaluate(()=>payments),['pix']);
});

test('T22-C41-complemento reaberto mantém prazo e permite escolher Pix ao vencer', async t => {
 const extra = { kind:'complement', name:'Guia', priceCents:800, offerId:'extra', revision:'5', expiresAt:action.expiresAt };
 const page = await render(t,'ConversionPromotion',{action:extra,countdown:true},['ConversionBenefits']);
 await page.getByText('Guia').waitFor();
 await page.clock.runFor(2000);
 await page.evaluate(action => show({action,countdown:true}),extra);
 await page.getByText(/00:03/).waitFor();
 await page.clock.runFor(3000);
 await page.getByText('Guia').waitFor({state:'hidden'});
 await page.getByText('Pagar').click();
 assert.deepEqual(await page.evaluate(()=>payments),['pix']);
 assert.deepEqual(await page.evaluate(()=>responses),[]);
});
