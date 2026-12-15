// @vitest-environment jsdom
import {afterEach,describe,expect,it,vi} from 'vitest';
import type {CashbackMetrics,CashbackProgramView} from '@zyon/shared-types';
import {ui} from '../meta-ads-agent/test-helpers.js';
import {CashbackOverview} from './CashbackOverview.js';
vi.mock('../overview/components/ChartWrapper.js',()=>({ChartWrapper:()=> <div/>}));
const data:CashbackMetrics={from:'2026-10-01T03:00:00Z',to:'2026-10-31T02:59:59Z',asOf:'2026-11-18T12:00:00Z',grantedCents:12000,releasedCents:1000,redeemedCents:4000,restoredCents:500,expiredCents:600,reversedCents:700,lossCents:800,pendingCents:2000,availableCents:3000,reservedCents:500,buyersGranted:8,buyersRedeemed:3,ordersWithCashback:4,associatedRevenueCents:42000,budgetCommittedCents:2000,budgetIssuedCents:3000,budgetLimitCents:10000,dailyMovements:[]};
const program={merchantId:'m',status:'active',version:1,published:{},draft:null,updatedAt:null} as CashbackProgramView;
const views:ReturnType<typeof ui>[]=[];afterEach(async()=>{for(const v of views.splice(0))await v.close();});
async function render(overrides:Partial<Parameters<typeof CashbackOverview>[0]>={}){const v=ui();views.push(v);await v.render(<CashbackOverview data={data} program={program} onConfigure={()=>{}} onStartAssistant={()=>{}} onRetry={()=>{}} {...overrides}/>);return v;}
describe('overview data scopes',()=>{
 it('CBX-02 distinguishes movement interval from the current stock timestamp',async()=>{const v=await render();expect(v.container.querySelector('[aria-label="Período das movimentações"]')?.textContent).toContain('01/10/2026');expect(v.container.querySelector('[aria-label="Saldos atuais"]')?.textContent).toContain('18/11/2026');expect(v.container.querySelector('[aria-label="Saldos atuais"]')?.textContent).toContain('30,00');expect(v.container.querySelector('[aria-label="Saldos atuais"]')?.textContent).toContain('20,00');expect(v.container.querySelector('[aria-label="Saldos atuais"]')?.textContent).toContain('5,00');});
 it('CBX-06 CBX-07 identifies the current budget month and counts issued plus committed',async()=>{const v=await render();const budget=v.container.querySelector('[aria-label="Orçamento mensal atual"]')!;expect(budget.textContent).toContain('novembro de 2026');expect(budget.textContent).toContain('50%');expect(budget.querySelector('progress')?.value).toBe(50);expect(budget.textContent).toContain('30,00');expect(budget.textContent).toContain('20,00');expect(budget.textContent).toContain('100,00');});
 it('CBX-07 shows true over-limit occupancy while bounding the visual bar',async()=>{const v=await render({data:{...data,budgetIssuedCents:12000}});const budget=v.container.querySelector('[aria-label="Orçamento mensal atual"]')!;expect(budget.textContent).toContain('140%');expect(budget.querySelector('progress')?.value).toBe(100);expect(budget.textContent).toContain('Limite mensal atingido');});
 it('CBX-06 has no fabricated percentage or progress for an unlimited budget',async()=>{const v=await render({data:{...data,budgetLimitCents:null}});const budget=v.container.querySelector('[aria-label="Orçamento mensal atual"]')!;expect(budget.textContent).toContain('Sem limite mensal');expect(budget.querySelector('progress')).toBeNull();expect(budget.textContent).not.toContain('%');});
 it('CBK-02 puts setup immediately before the first KPI group',async()=>{
  const v=await render({program:{...program,status:'disabled',version:0,published:null}});
  const setup=v.container.querySelector('.cashback-get-started');
  expect(setup?.nextElementSibling?.querySelector('.stat-card')).toBeTruthy();
 });
 it('CBK-01 CBK-03 keeps checkout and initial setup out of configured stores',async()=>{
  for(const rules of [program,{...program,draft:program.published,published:null}]){
   const v=await render({program:rules});
   expect(v.container.textContent).toContain('Crédito gerado');
   expect(v.container.textContent).not.toMatch(/Pagamento falhou|Comece pelas regras/);
  }
 });
 it('CBX-09 offers functioning manual and guided paths for an unpublished program',async()=>{const configure=vi.fn(),start=vi.fn();const v=await render({program:{...program,status:'disabled',version:0,published:null},onConfigure:configure,onStartAssistant:start});await v.click('Configurar manualmente');await v.click('Configurar com o assistente');expect(configure).toHaveBeenCalledOnce();expect(start).toHaveBeenCalledOnce();expect(v.container.textContent).toContain('Comece pelas regras da sua loja');});
 it('CBX-05 keeps truthful zeros and associated-revenue qualification',async()=>{const v=await render({data:{...data,dailyMovements:[],grantedCents:0}});expect(v.container.textContent).toContain('Nenhuma movimentação no período');expect(v.container.textContent).toContain('0,00');expect(v.container.textContent).toContain('Não representa aumento de receita causado pelo programa');expect(v.container.textContent).toContain('Perda promocional');expect(v.container.textContent).toContain('Crédito restituído');});
 it('CBX-02 never replaces unavailable data with fake zero metrics and permits retry',async()=>{const retry=vi.fn();const v=await render({data:null,error:'Falha de conexão',onRetry:retry});expect(v.container.textContent).toContain('Falha de conexão');expect(v.container.textContent).not.toContain('R$');await v.click('Tentar novamente');expect(retry).toHaveBeenCalledOnce();await v.render(<CashbackOverview data={null} loading program={program} onConfigure={()=>{}} onStartAssistant={()=>{}} onRetry={retry}/>);expect(v.container.querySelector('[role="status"]')?.textContent).toContain('Carregando');expect(v.container.querySelector('progress')).toBeNull();});
});
