import {useEffect,useId,useRef,useState,type ReactNode} from 'react';
import {ArrowLeft,RefreshCw} from 'lucide-react';
import type {MetaAdsCampaignWorkspaceRow,MetaAdsOverview,MetaAdsExecution,MetaAdsProposal} from '@zyon/shared-types';
import type {MetaAdsAgentApi} from '../../api/endpoints/meta-ads-agent.js';
import type {CampaignApprovalApi} from './api.js';
import {CampaignPreparationPanel} from './CampaignPreparationPanel.js';
import {DraftCampaignPreview} from './DraftCampaignPreview.js';
import {ProposalReview} from './ProposalReview.js';
import {campaignAudience} from './CampaignWorkspace.js';
import {executionFeedback,executionStates,useAction} from './presentation.js';
import {CampaignQuickActions} from './CampaignQuickActions.js';
import {CampaignListMetrics} from './CampaignListMetrics.js';
import {CampaignSalesResults} from './CampaignSalesResults.js';
import {PeriodFilter} from '../../components/PeriodFilter.js';
import {useCampaignObservation} from './useCampaignObservation.js';
import './campaign-workspace.css';
export interface CampaignWorkspaceDetailProps {initialAdId?:string;reviewProposalId?:string;merchantId:string;row:MetaAdsCampaignWorkspaceRow;overview:MetaAdsOverview;api:MetaAdsAgentApi;approval:CampaignApprovalApi;onBack():void;onUpdated():void|Promise<void>;onEdit():void;onSetup():void;onCorrectBudget?():void;children?:ReactNode;pollMs?:number;backInToolbar?:boolean;period?:{since:string;until:string};onPeriodChange?(since:string,until:string):void;refreshRevision?:number}
function ExecutionReadback({execution,api,onUpdated}:{execution:MetaAdsExecution;api:MetaAdsAgentApi;onUpdated():void|Promise<void>}){const [result,setResult]=useState(execution),action=useAction();return <section className="ads-detail__change" aria-label="Situação da alteração"><h3>Conferir situação da campanha</h3><p role="status">{executionStates[result.status]}</p>{['sending','execution_unknown','publishing','active_unconfirmed','remote_draft'].includes(result.status)&&<button type="button" className="zyn-btn zyn-btn--outline" disabled={action.busy} onClick={()=>void action.run(async()=>{const next=await api.reconcile(result.id);setResult(next);await onUpdated();return next;},executionFeedback)}>Consultar estado na Meta</button>}{action.error&&<p role="alert">{action.error}</p>}</section>;}
export function CampaignWorkspaceDetail({initialAdId,reviewProposalId,merchantId,row:initialRow,overview,api,approval,onBack,onUpdated,onEdit,onSetup,onCorrectBudget,children,pollMs=5000,backInToolbar=false,period,onPeriodChange,refreshRevision}:CampaignWorkspaceDetailProps){
 const live=useCampaignObservation({row:initialRow,api,merchantId,accountId:overview.connection.account?.id??null,epoch:overview.connection.epoch,entitled:overview.entitled,period,revision:refreshRevision});
 const row=live.row,selectedMetrics=row.metrics&&(!period||row.metrics.since===period.since&&row.metrics.until===period.until)?row.metrics:null,c=row.campaign,section=useRef<HTMLElement>(null),heading=useRef<HTMLHeadingElement>(null),title=useId(),feedback=useAction();
 async function updated(){await onUpdated();if(live.enabled)await live.refresh().catch(()=>{});}
 const [publication,setPublication]=useState<MetaAdsProposal|null>(null),publishAction=useAction(),publishKey=useRef<{version:string;key:string}|null>(null);
 useEffect(()=>{heading.current?.focus({preventScroll:true});const anchor=backInToolbar?section.current?.closest('.meta-ads-agent')?.querySelector('.mga-workspace-toolbar'):section.current;anchor?.scrollIntoView?.({block:'start'});},[c.id,backInToolbar]);
 const sales = period && c.remoteCampaignId ? <CampaignSalesResults
   key={JSON.stringify([overview.connection.account?.id,overview.connection.epoch])}
   showMeta={false} merchantId={merchantId} campaignId={c.id} initialAdId={initialAdId}
   since={period.since} until={period.until} api={api} metrics={selectedMetrics}/> : null;
 const owned=c.createdByAgent&&c.managed&&c.lifecycle?.state!=='archived';
 const launches=overview.proposals.filter(p=>p.campaignId===c.id&&p.kind==='launch').sort((a,b)=>b.createdAt.localeCompare(a.createdAt));
 const selected=overview.proposals.find(p=>p.id===row.pendingProposalId),launch=selected?.kind==='launch'?selected:launches[0];
 const requested=overview.proposals.find(p=>p.id===reviewProposalId&&p.campaignId===c.id),requestedLaunchId=reviewProposalId&&(!requested||requested.kind==='launch')?reviewProposalId:undefined;
 const preparing=owned&&(!!requestedLaunchId||!c.remoteCampaignId||!!launch&&['pending_review','approved'].includes(launch.status));
 const executions=overview.executions.filter(e=>e.campaignId===c.id).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt)||b.id.localeCompare(a.id)),latest=executions.find(e=>e.status===c.status)??executions[0];
 const revision=JSON.stringify([c.updatedAt,overview.connection.epoch,overview.media.filter(m=>m.campaignId===c.id).map(m=>m.id),overview.proposals.filter(p=>p.campaignId===c.id).map(p=>[p.id,p.status,p.executionId])]);
 const changes=[...overview.proposals,...(publication&&!overview.proposals.some(p=>p.id===publication.id)?[publication]:[])].filter(p=>p.campaignId===c.id&&p.kind!=='launch'&&['pending_review','approved'].includes(p.status));
 const pending=executions.some(e=>['reserved','sending','publishing','execution_unknown'].includes(e.status));
 const canReviewPublication=owned&&overview.entitled&&!preparing&&!!c.remoteCampaignId&&['remote_paused','remote_draft'].includes(c.status)&&!pending&&!changes.length;
 async function reviewPublication(){
  if(!canReviewPublication)return;
  const version=JSON.stringify([c.id,c.updatedAt,overview.connection.epoch]);
  if(publishKey.current?.version!==version)publishKey.current={version,key:crypto.randomUUID()};
  const proposal=await api.propose(c.id,{kind:'publish',after:{},reasoning:'Publicar a campanha com o anúncio e o investimento revisados.',idempotencyKey:publishKey.current.key});
  setPublication(proposal);await onUpdated();
 }
 return <section ref={section} className={`ads-detail dashboard-ui${c.remoteCampaignId?' ads-detail--published':''}`} aria-labelledby={title}>
  {!backInToolbar&&<button type="button" className="zyn-btn zyn-btn--ghost ads-detail__back" onClick={onBack}><ArrowLeft size={16} aria-hidden="true"/>Voltar às campanhas</button>}
  <header className="ads-detail__heading"><div><h2 id={title} ref={heading} tabIndex={-1}>{c.draft.name}</h2><div className="ads-detail__status"><span className="ads-workspace__state" data-state={row.group}>{row.stateLabel}</span>{overview.connection.status==='connected'&&<span className="ads-detail__connected"><span aria-hidden="true"/>Meta conectada</span>}</div>{row.observation&&<p className="ads-detail__status-help">{({active:'A Meta confirmou a ativação. Aguardando as primeiras exibições.',delivering:'Seu anúncio já está recebendo exibições.',processing:'A Meta está preparando seu anúncio para exibir.',review:'Aguardando a análise do anúncio pela Meta.',paused:'A exibição está pausada.',rejected:'Confira o anúncio antes de voltar a exibir.',unavailable:'Não foi possível confirmar a situação. Atualize os resultados.'})[row.observation.phase]}</p>}</div><div className="ads-detail__actions">{owned&&overview.entitled?<CampaignQuickActions row={row} api={api} onChanged={updated} onFeedback={(type,message)=>{if(type!=='pending')feedback.notify(type,message);}} onVerify={live.enabled?undefined:()=>onUpdated()}/>:null}{owned&&overview.entitled?<button type="button" className="zyn-btn zyn-btn--outline" onClick={onEdit}>Editar campanha</button>:null}{live.enabled&&<button type="button" className="zyn-btn zyn-btn--outline" disabled={live.busy||feedback.busy} onClick={()=>void feedback.run(()=>live.refresh(),'Situação, público e resultados atualizados.')}><RefreshCw size={15} aria-hidden="true"/>{live.busy?'Atualizando…':'Atualizar resultados'}</button>}</div></header>
  {initialAdId && sales}
  <div className="ads-detail__audience"><h3>Público da campanha</h3><p>{row.audience.source==='unavailable'&&live.enabled?(live.busy?'Buscando o público na Meta…':'Atualize os resultados para consultar o público na Meta.'):campaignAudience(row.audience)}</p>{row.audience.source!=='unavailable'?<small>{row.audience.source==='verified'?(row.audience.checkedAt?`Confirmado na Meta em ${new Date(row.audience.checkedAt).toLocaleDateString('pt-BR')}.`:'Confirmado na Meta.'):'Planejado para este anúncio. A configuração é conferida antes da publicação.'}</small>:null}</div>
  {live.error&&<p className="ads-detail__refresh-error" role="alert">{live.error} Os últimos dados disponíveis foram preservados.</p>}
  {row.observation?.missing.length?<p className="ads-detail__refresh-error" role="status">{row.observation.missing.includes('metrics')?'A Meta não retornou os números desta consulta.':'Parte dos dados ainda não foi confirmada na Meta.'} Tente atualizar os resultados.</p>:null}
  {period&&c.remoteCampaignId&&<section className="ads-detail__performance" aria-label="Indicadores desta campanha"><header><h3>Resultados desta campanha</h3>{onPeriodChange&&<PeriodFilter presets={[{key:'7',label:'7 dias'},{key:'14',label:'14 dias'},{key:'30',label:'30 dias'}]} active="" from={period.since} to={period.until} onPreset={key=>{const end=new Date(),start=new Date(end);start.setDate(end.getDate()-(Number(key)-1));const day=(d:Date)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;onPeriodChange(day(start),day(end));}} onDate={(field,value)=>onPeriodChange(field==='from'?value:period.since,field==='to'?value:period.until)}/>}</header><CampaignListMetrics destination={c.draft.destination} metrics={selectedMetrics??undefined} loading={live.busy} error={row.observation?.missing.includes('metrics')?'Não foi possível atualizar os números da Meta.':undefined}/>{row.observation&&<small className="ads-detail__checked">Consulta à Meta: {new Date(row.observation.checkedAt).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})}</small>}</section>}
  {c.opportunity?<aside className="ads-detail__opportunity"><h3>Por que a Zyon escolheu este produto</h3><p>{c.opportunity.reason}</p></aside>:null}
  {!live.enabled&&owned&&!preparing&&overview.entitled&&latest&&['sending','execution_unknown','publishing','active_unconfirmed','remote_draft'].includes(latest.status)?<ExecutionReadback key={`${latest.id}:${latest.updatedAt}`} execution={latest} api={api} onUpdated={onUpdated}/>:null}
  {preparing?<CampaignPreparationPanel showHeading={false} merchantId={merchantId} campaignId={c.id} proposalId={requestedLaunchId??launch?.id} hasLaunch={!!requestedLaunchId||!!launch} refreshRevision={revision} api={approval} entitled={overview.entitled} pollMs={pollMs} timezone={row.metrics?.timezone} onUpdated={onUpdated} onReconcile={id=>api.reconcile(id)} campaign={c} media={overview.media} connection={overview.connection} onSetup={onSetup} onCorrectBudget={onCorrectBudget??onEdit}/>:c.createdByAgent?<DraftCampaignPreview showAudience={!c.remoteCampaignId} showHeading={false} key={c.id} campaign={c} media={overview.media} timezone={row.metrics?.timezone}/>:<p>O conteúdo desta campanha externa não está disponível para edição.</p>}
  {canReviewPublication?<div className="mga-actions"><button type="button" disabled={publishAction.busy} onClick={()=>void publishAction.run(reviewPublication,'Confira o anúncio e o investimento antes de publicar.')}>{publishAction.busy?'Carregando revisão…':'Revisar publicação'}</button></div>:null}
  {publishAction.error&&<p role="alert">{publishAction.error}</p>}
  {owned?changes.map(p=><section className="ads-detail__change" key={p.id}><h3>{p.kind==='publish'?'Publicar campanha':'Alteração para revisar'}</h3><ProposalReview publishOnApproval={p.kind==='publish'} proposal={p} execution={overview.executions.find(e=>e.proposalId===p.id)} entitled={overview.entitled} connectionEpoch={overview.connection.epoch} api={api} onUpdated={updated}/></section>):null}
  {children}
  {!initialAdId && sales}
 </section>;
}
