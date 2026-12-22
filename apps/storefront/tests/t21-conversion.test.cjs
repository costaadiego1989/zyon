const test = require('node:test');
const assert = require('node:assert/strict');
const { render } = require('./conversion-browser.cjs');
test('T21-C14-progresso sobre subtotal elegível muda com quantidade',async t=>{
 const page=await render(t,'ConversionBenefits',{view:{shipping:{eligibleCents:2500,minimumCents:10000,gapCents:7500,state:'pending'},cashback:{eligibleCents:1000,minimumCents:2000,gapCents:1000,state:'pending'}}});
 assert.deepEqual(await page.locator('progress').evaluateAll(nodes=>nodes.map(n=>n.position)),[.25,.5]);
 assert.match(await page.innerText('body'),/75,00/);
 await page.evaluate(()=>show({view:{shipping:{eligibleCents:5000,minimumCents:10000,gapCents:5000,state:'pending'},cashback:{gapCents:0,projectedCents:800},savingsCents:900}}));
 assert.equal(await page.locator('progress').evaluate(n=>n.position),.5);
 assert.match(await page.innerText('body'),/Economia.*9,00/);
 assert.match(await page.innerText('body'),/Cashback previsto.*8,00/);
});

test('T6-C13-a mesma compra separa economia imediata e cashback futuro nos dois canais', async t => {
 const { conversionMessage } = await import('../../api/src/modules/whatsapp-channel/application/services/whatsapp-conversion-message.ts');
 const view = { strategy:'balanced', savingsCents:1000, cashback:{ gapCents:0, projectedCents:500 } };
 const page = await render(t,'ConversionBenefits',{view});
 const shop = await page.getByRole('status').innerText();
 const whatsapp = conversionMessage(view).text;
 for (const summary of [shop,whatsapp]) {
   assert.match(summary,/Economia nesta compra:? R\$\s*10,00/);
   assert.match(summary,/Cashback previsto(?: para usar depois)?:? R\$\s*5,00/);
   assert.match(summary,/para usar depois/);
   assert.doesNotMatch(summary,/15,00/);
 }
});
