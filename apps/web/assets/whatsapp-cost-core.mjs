// Public, deterministic estimator. No network, storage or account access.
export const defaults = Object.freeze({ currency: 'BRL', marketing: 1000, utility: 2000, authentication: 0, marketingFree: 0, utilityFree: 0, authenticationFree: 0, service: 3000, serviceFree: 0, serviceAllowance: 1000, agentMessages: 0, tokensPerMessage: 20000, exchange: 5, providerFixed: 0, providerMarkup: 0, otherAI: 0 });
const countFields = ['marketing', 'utility', 'authentication', 'marketingFree', 'utilityFree', 'authenticationFree', 'service', 'serviceFree'];
export function validate(input) {
  const values = { ...defaults, ...input }, errors = {};
  if (!['BRL', 'USD'].includes(values.currency)) errors.currency = 'Escolha BRL ou USD.';
  const number = (key, min, max, integer = false) => {
    const raw = values[key];
    const value = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
    if (!Number.isFinite(value) || value < min || value > max || integer && !Number.isInteger(value)) errors[key] = integer ? `Use um número inteiro entre ${min} e ${max}.` : `Use um valor entre ${min} e ${max}.`;
    values[key] = value;
  };
  countFields.forEach(key => number(key, 0, 100000000, true));
  number('serviceAllowance', 0, 1000, true);
  number('agentMessages', 0, 1000000, true); number('tokensPerMessage', 1, 1000000, true);
  number('exchange', 0.01, 100); number('providerFixed', 0, 10000000); number('providerMarkup', 0, 1000); number('otherAI', 0, 10000000);
  for (const category of ['marketing', 'utility', 'authentication', 'service']) if (values[category + 'Free'] > values[category]) errors[category + 'Free'] = 'A quantidade isenta não pode superar a quantidade entregue.';
  return { values, errors, valid: Object.keys(errors).length === 0 };
}
export function tierCost(count, tiers) {
  let used = 0, micros = 0;
  const breakdown = [];
  for (const tier of tiers) {
    const quantity = Math.max(0, Math.min(count - used, tier.upTo === null ? count : tier.upTo - used));
    if (quantity) { const cost = quantity * Math.round(tier.rate * 1e6); micros += cost; breakdown.push({ quantity, rate: tier.rate, cost: cost / 1e6 }); }
    used += quantity;
    if (used >= count) break;
  }
  if (used !== count) throw new Error('Tabela de faixas incompleta.');
  return { cost: micros / 1e6, breakdown };
}
const precise = value => Math.round(value * 1e6) / 1e6;
export function calculate(input, rates) {
  const checked = validate(input);
  if (!checked.valid) return checked;
  const v = checked.values, card = rates.rateCards[v.currency], rows = [];
  for (const category of ['marketing', 'utility', 'authentication']) {
    const billed = v[category] - v[category + 'Free'];
    const result = category === 'marketing' ? { cost: precise(billed * card.marketing), breakdown: billed ? [{ quantity: billed, rate: card.marketing, cost: precise(billed * card.marketing) }] : [] } : tierCost(billed, card[category + 'Tiers']);
    rows.push({ category, delivered: v[category], exempt: v[category + 'Free'], billed, ...result });
  }
  const serviceOutside = v.service - v.serviceFree, allowanceUsed = Math.min(serviceOutside, v.serviceAllowance), billed = serviceOutside - allowanceUsed;
  rows.push({ category: 'service', delivered: v.service, exempt: v.serviceFree + allowanceUsed, billed, allowanceUsed, cost: precise(billed * card.service), breakdown: billed ? [{ quantity: billed, rate: card.service, cost: precise(billed * card.service) }] : [] });
  const messageCost = precise(rows.reduce((sum, row) => sum + row.cost, 0));
  const agentUSD = precise(v.agentMessages * v.tokensPerMessage / 1e6 * rates.agentUSDPerMillionTokens);
  const agentCost = precise(agentUSD * (v.currency === 'BRL' ? v.exchange : 1));
  const metaTotal = precise(messageCost + agentCost), providerMarkupCost = precise(messageCost * v.providerMarkup / 100);
  const total = precise(metaTotal + v.providerFixed + providerMarkupCost + v.otherAI);
  const delivered = rows.reduce((sum, row) => sum + row.delivered, v.agentMessages);
  return { ...checked, rows, messageCost, agentUSD, agentCost, metaTotal, providerMarkupCost, total, delivered, perMessage: delivered ? total / delivered : 0 };
}
export function scenarioCSV(result, rates) {
  if (!result.valid) throw new Error('Revise os campos antes de exportar.');
  const rows = [['categoria', 'entregues', 'isentas', 'cobradas', 'custo', 'moeda'], ...result.rows.map(row => [row.category, row.delivered, row.exempt, row.billed, row.cost.toFixed(6), result.values.currency]), ['Meta Business Agent', result.values.agentMessages, 0, result.values.agentMessages, result.agentCost.toFixed(6), result.values.currency], ['Provedor fixo', '', '', '', result.values.providerFixed, result.values.currency], ['Acrescimo provedor sobre mensagens', '', '', '', result.providerMarkupCost.toFixed(6), result.values.currency], ['Outros custos IA', '', '', '', result.values.otherAI, result.values.currency], ['Total antes de impostos', '', '', '', result.total.toFixed(6), result.values.currency], ['Cambio hipotetico BRL por USD', result.values.exchange], ['Tokens por mensagem do agente', result.values.tokensPerMessage], ['Franquia disponivel de servico', result.values.serviceAllowance], ['Vigencia', rates.effectiveFrom], ['Consulta', rates.checkedAt], ['Fonte', rates.source]];
  rows.push(['Mercado', rates.market], ...Object.entries(result.values).map(([key, value]) => [`Parametro: ${key}`, value]));
  return '\uFEFF' + rows.map(row => Array.from({ length: 6 }, (_, i) => `"${String(row[i] ?? '').replaceAll('"', '""')}"`).join(';')).join('\r\n');
}
