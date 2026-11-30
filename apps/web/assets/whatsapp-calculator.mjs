import { defaults, calculate, scenarioCSV } from './whatsapp-cost-core.mjs';
const form = document.getElementById('whatsapp-calculator');
const rates = JSON.parse(document.getElementById('calculator-data').textContent);
const labels = { marketing: 'Marketing', utility: 'Utilidade', authentication: 'Autenticação', service: 'Serviço' };
const byID = id => document.getElementById(id);
const format = (value, currency) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency }).format(value);
const count = value => value.toLocaleString('pt-BR');
let result;
function render() {
  result = calculate(Object.fromEntries(new FormData(form)), rates);
  for (const name of Object.keys(defaults)) {
    const control = form.elements.namedItem(name), error = result.errors[name];
    control.setAttribute('aria-invalid', String(Boolean(error)));
    if (byID(name + '-error')) byID(name + '-error').textContent = error || '';
  }
  byID('export-scenario').disabled = !result.valid; byID('share-scenario').disabled = !result.valid;
  if (!result.valid) {
    byID('calc-mobile-total').textContent = 'Revisar campos'; document.querySelector('.calc-mobile-summary').href = '#whatsapp-calculator';
    byID('calc-total').textContent = '—'; byID('calc-summary').textContent = 'Revise os campos indicados para atualizar a estimativa.';
    byID('calc-form-status').textContent = `${Object.keys(result.errors).length} campo(s) precisam de revisão.`;
    byID('calc-rows').replaceChildren();
    for (const id of ['calc-messages', 'calc-agent', 'calc-provider', 'calc-other-ai']) byID(id).textContent = '—';
    byID('calc-breakdown').replaceChildren(); byID('calc-assumptions').textContent = 'Sem resultado válido para os valores atuais.';
    return;
  }
  const v = result.values, money = value => format(value, v.currency);
  byID('calc-total').textContent = money(result.total);
  byID('calc-mobile-total').textContent = money(result.total); document.querySelector('.calc-mobile-summary').href = '#resultado';
  byID('calc-summary').textContent = `${count(result.delivered)} mensagens entregues no cenário. Antes de impostos, anúncios e custos de pagamento.`;
  byID('calc-form-status').textContent = `Estimativa atualizada: ${money(result.total)}.`;
  document.querySelectorAll('[data-currency]').forEach(el => el.textContent = v.currency);
  byID('calc-rows').replaceChildren(...result.rows.map(row => {
    const tr = document.createElement('tr'), th = document.createElement('th'); th.scope = 'row'; th.textContent = labels[row.category]; tr.append(th);
    for (const value of [count(row.billed), money(row.cost)]) { const td = document.createElement('td'); td.textContent = value; tr.append(td); }
    return tr;
  }));
  byID('calc-messages').textContent = money(result.messageCost); byID('calc-agent').textContent = money(result.agentCost);
  byID('calc-provider').textContent = money(v.providerFixed + result.providerMarkupCost); byID('calc-other-ai').textContent = money(v.otherAI);
  byID('calc-assumptions').textContent = `Serviço: ${count(v.serviceAllowance)} de franquia disponível; ${count(result.rows[3].allowanceUsed)} usados. FEP informada: ${count(v.marketingFree + v.utilityFree + v.authenticationFree + v.serviceFree)} mensagens. Faixas progressivas do portfólio no Brasil.`;
  const details = [];
  for (const row of result.rows) {
    const p = document.createElement('p');
    p.textContent = `${labels[row.category]}: ${count(row.delivered)} entregues, ${count(row.exempt)} isentas. ` + (row.breakdown.map(tier => `${count(tier.quantity)} × ${tier.rate.toFixed(4)} ${v.currency} = ${tier.cost.toFixed(6)} ${v.currency}`).join('; ') || 'Nenhuma mensagem cobrada.');
    details.push(p);
  }
  const agent = document.createElement('p'); agent.textContent = `Agente Meta: ${count(v.agentMessages)} respostas × ${count(v.tokensPerMessage)} tokens × US$ 2 ÷ 1.000.000 = ${format(result.agentUSD, 'USD')}. ${v.currency === 'BRL' ? `Câmbio de planejamento informado: R$ ${v.exchange.toFixed(4)} por US$ 1.` : 'Sem conversão cambial.'}`; details.push(agent);
  byID('calc-breakdown').replaceChildren(...details);
}
let timer;
form.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(render, 180); });
form.addEventListener('change', render);
form.addEventListener('submit', event => { event.preventDefault(); render(); if (!result.valid) form.querySelector('[aria-invalid="true"]')?.focus(); });
form.addEventListener('reset', () => { clearTimeout(timer); setTimeout(() => { history.replaceState(null, '', location.pathname + location.search); byID('share-url').hidden = true; byID('share-label').hidden = true; byID('calc-action-status').textContent = ''; render(); }, 0); });
byID('export-scenario').addEventListener('click', () => {
  render(); if (!result.valid) return;
  const url = URL.createObjectURL(new Blob([scenarioCSV(result, rates)], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a'); a.href = url; a.download = 'simulacao-whatsapp-zyon.csv'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  byID('calc-action-status').textContent = 'CSV gerado com os valores, as hipóteses e a fonte da simulação.';
});
byID('share-scenario').addEventListener('click', async () => {
  render(); if (!result.valid) return;
  const params = new URLSearchParams({ v: '1', rates: rates.version, ...result.values });
  history.replaceState(null, '', location.pathname + location.search + '#' + params);
  byID('share-url').value = location.href; byID('share-url').hidden = false; byID('share-label').hidden = false;
  try { await navigator.clipboard.writeText(location.href); byID('calc-action-status').textContent = 'Link copiado. Ele contém os valores desta simulação.'; }
  catch { byID('share-url').focus(); byID('share-url').select(); byID('calc-action-status').textContent = 'Copie o link no campo acima para compartilhar o cenário.'; }
});
function loadShared() {
  if (!location.hash || location.hash.length > 4000) return;
  const params = new URLSearchParams(location.hash.slice(1)); if (params.get('v') !== '1') return;
  for (const name of Object.keys(defaults)) if (params.has(name)) form.elements.namedItem(name).value = params.get(name);
  render();
  byID('calc-action-status').textContent = params.get('rates') === rates.version ? 'Cenário compartilhado carregado. Confira as hipóteses.' : 'A versão tarifária do link é diferente. Valores recalculados pela tabela vigente indicada nesta página.';
  for (const detail of form.querySelectorAll('details')) if ([...detail.querySelectorAll('input')].some(input => Number(input.value) !== defaults[input.name])) detail.open = true;
}
window.addEventListener('hashchange', loadShared);
render(); loadShared();
