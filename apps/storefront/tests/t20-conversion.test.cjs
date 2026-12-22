const test = require('node:test');
const assert = require('node:assert/strict');
const { render } = require('./conversion-browser.cjs');
test('T20-C16-frete condicional e legado sem promessa', async t => {
  const page = await render(t, 'RuleNotices', { notices: [
    { message: 'Frete grátis acima de R$ 100', state:'pending', reachable:true },
    { message: 'Frete grátis conforme destino' },
  ] });
  assert.match(await page.innerText('body'), /conforme destino/);
  assert.equal(await page.getByText('BENEFÍCIO ATIVO').count(), 0);
  await page.evaluate(() => show({ notices:[{ message:'Envio confirmado',state:'applied' }] }));
  await page.getByText('BENEFÍCIO ATIVO').waitFor();
});
