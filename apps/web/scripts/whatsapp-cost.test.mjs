import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { calculate, defaults, tierCost, validate, scenarioCSV } from '../assets/whatsapp-cost-core.mjs';
const rates = JSON.parse(await readFile(new URL('../content/whatsapp-rates.json', import.meta.url), 'utf8'));
const empty = { ...defaults, marketing: 0, utility: 0, service: 0 };
test('official base rates and six progressive tiers retain audited values', () => {
  assert.equal(rates.rateCards.BRL.marketing, .3217); assert.equal(rates.rateCards.USD.service, .0068);
  assert.equal(rates.rateCards.BRL.utilityTiers[1].rate, .0333);
  assert.equal(rates.rateCards.USD.authenticationTiers[5].rate, .0051);
});
test('worked BRL example is 321.70 + 70 + 70 = 461.70', () => assert.equal(calculate(defaults, rates).total, 461.7));
test('zero activity produces zero, including average', () => { const r = calculate(empty, rates); assert.equal(r.total, 0); assert.equal(r.perMessage, 0); });
test('service allowance boundary is per phone and never discounts templates', () => {
  for (const [service, cost] of [[999, 0], [1000, 0], [1001, .035]]) assert.equal(calculate({ ...empty, service }, rates).total, cost);
  assert.equal(calculate({ ...empty, utility: 1000 }, rates).total, 35);
  assert.equal(calculate({ ...empty, service: 1001, serviceAllowance: 0 }, rates).total, 35.035);
});
test('FEP exemptions are subtracted once and apply to every regular category', () => {
  const r = calculate({ ...empty, marketing: 10, marketingFree: 10, utility: 10, utilityFree: 10, authentication: 10, authenticationFree: 10, service: 2000, serviceFree: 500 }, rates);
  assert.equal(r.total, 17.5); assert.equal(r.rows[3].billed, 500); assert.equal(r.rows[3].exempt, 1500);
});
test('utility and authentication tiers apply only to incremental messages', () => {
  const u = rates.rateCards.BRL.utilityTiers, a = rates.rateCards.USD.authenticationTiers;
  assert.equal(tierCost(250000, u).cost, 8750); assert.equal(tierCost(250001, u).cost, 8750.0333);
  assert.equal(tierCost(500001, a).cost, 3400.0065);
  assert.equal(tierCost(70000001, u).cost, 2055925.0263);
});
test('agent token charge includes delivery, has no service allowance and converts only when needed', () => {
  const usd = calculate({ ...empty, currency: 'USD', agentMessages: 10, tokensPerMessage: 20000 }, rates);
  assert.equal(usd.total, .4); assert.equal(usd.messageCost, 0);
  const brl = calculate({ ...empty, agentMessages: 10, tokensPerMessage: 25000, exchange: 6 }, rates);
  assert.equal(brl.agentUSD, .5); assert.equal(brl.total, 3);
});
test('provider markup has a stated base and costs remain separate', () => {
  const r = calculate({ ...empty, marketing: 1000, providerMarkup: 10, providerFixed: 20, otherAI: 15 }, rates);
  assert.equal(r.providerMarkupCost, 32.17); assert.equal(r.total, 388.87);
});
test('invalid, non-finite, fractional and inconsistent input never yields a result', () => {
  for (const value of ['', -1, NaN, Infinity, 1.5, 100000001, '1e100']) assert.equal(calculate({ ...empty, service: value }, rates).valid, false);
  for (const input of [{ marketing: 1, marketingFree: 2 }, { currency: 'EUR' }, { exchange: 0 }, { serviceAllowance: 1001 }, { tokensPerMessage: 0 }]) assert.equal(validate(input).valid, false);
});
test('CSV includes assumptions, six-decimal calculation, source and date', () => {
  const csv = scenarioCSV(calculate(defaults, rates), rates); assert.ok(csv.includes('461.700000')); assert.ok(csv.includes(rates.source)); assert.ok(csv.includes('2026-10-01')); assert.ok(csv.includes('Franquia disponivel'));
  for (const key of Object.keys(defaults)) assert.ok(csv.includes(`Parametro: ${key}`), `Missing reproducible input: ${key}`);
  assert.ok(csv.includes('Brazil')); assert.ok(csv.split('\r\n').every(line => line.split(';').length === 6));
});
