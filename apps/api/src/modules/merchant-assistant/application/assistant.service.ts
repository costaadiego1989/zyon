import type { AssistantArtifact, AssistantReference } from '@zyon/shared-types';
import { createHash } from 'node:crypto';
import { canonicalJson } from '../../../shared/http/canonical-json.js';
import { reviewGeneratedText } from '../../../shared/llm/semantic-review.js';
import { AssistantError, type AssistantRepository } from '../domain/assistant.port.js';
import type { AssistantContextPort, AssistantToolInput, UncitedAssistantResponse } from '../domain/context.port.js';
import { CASHBACK_KNOWLEDGE_FALLBACK_NOTICE, type AssistantKnowledgePort, type RetrievedAssistantKnowledge } from '../domain/knowledge.port.js';
import type { AssistantAcceptedInput, AssistantModelMessage, AssistantModelPort, AssistantModelResult } from '../domain/model.port.js';
import { assertAssistantTurnLease } from './turn-admission.service.js';

interface Dependencies { repo: AssistantRepository; context: AssistantContextPort; knowledge: AssistantKnowledgePort; model: AssistantModelPort; clock?: () => Date; }
export interface AssistantResponse { reply: string; references: AssistantReference[]; artifacts: AssistantArtifact[]; }
export type AssistantResponseInput = Pick<AssistantToolInput, 'scope' | 'threadId' | 'turnId' | 'leaseToken'>;
const unavailable = 'Não encontrei evidência suficiente nas fontes vigentes para confirmar essa informação. Posso ajudar a verificar os dados da loja ou você pode tentar novamente mais tarde.';
const digest = (value: unknown) => createHash('sha256').update(canonicalJson(value)).digest('hex');
const safeCode = (error: unknown) => {
  const value = error as { code?: unknown; status?: unknown };
  return typeof value?.code === 'string' && /^(assistant_|campaign_|creative_|image_|generation_|proposal_|approval_|addon_|meta_|automatic_|automation_)[a-z0-9_]{1,100}$/.test(value.code) ? value.code : 'assistant_tool_failed';
};
function toolContent(value: unknown, exactCashback = false): string {
  const json = JSON.stringify(value);
  if (exactCashback) {
    if (Buffer.byteLength(json, 'utf8') > 48000) throw new AssistantError('assistant_context_limit', 429);
    return json;
  }
  if (Buffer.byteLength(json, 'utf8') <= 10000) return json;
  // Large descriptions/media stay canonical in artifacts and persistence, not in model history.
  return JSON.stringify({ truncated: true, content: json.slice(0, 4500), note: 'Consulte o artefato canônico. Conteúdo truncado não comprova campos omitidos.' });
}

export class AssistantService {
  private readonly clock: () => Date;
  constructor(private readonly deps: Dependencies) { this.clock = deps.clock ?? (() => new Date()); }
  private async current(input: AssistantResponseInput) {
    await this.deps.context.authorizeInvocation(input.scope);
    return this.deps.repo.atomic(input.scope, input.threadId, async tx => {
      const turn = await tx.turn(input.turnId); assertAssistantTurnLease(turn, input.leaseToken, this.clock());
      return { turn, thread: structuredClone(tx.thread) };
    });
  }
  async respond(input: AssistantResponseInput): Promise<AssistantResponse> {
    const initial = await this.current(input);
    const captured=await this.deps.context.prepareTurn?.(input);
    const history = (await this.deps.repo.turns(input.scope, input.threadId, { limit: 12 })).turns
      .filter(t => t.ordinal < initial.turn.ordinal && t.status === 'completed').slice(-8);
    const segments:AssistantModelMessage[][]=[];let historyBytes=0;
    for(const turn of [...history].reverse()){
      const segment:AssistantModelMessage[]=[{role:'user',content:turn.message.slice(0,1800)},...(turn.reply?[{role:'assistant' as const,content:turn.reply.slice(0,1800)}]:[])];
      const bytes=Buffer.byteLength(JSON.stringify(segment),'utf8');if(historyBytes+bytes>16000)break;historyBytes+=bytes;segments.unshift(segment);
    }
    const messages:AssistantModelMessage[]=segments.flat();let historyMessages=messages.length;
    messages.push({ role: 'user', content: initial.turn.message });
    let knowledge: RetrievedAssistantKnowledge[];
    const knowledgeScope=Object.freeze({...this.deps.context.knowledgeScope,merchantId:input.scope.merchantId});
    const previousQuestion=knowledgeScope.context==='meta_ads'?(history.at(-1)?.reply??''):'';
    const retrievalQuery=previousQuestion?`${initial.turn.message.slice(0,6500)}\nContexto anterior: ${previousQuestion.slice(0,1200)}`:initial.turn.message;
    let fallback=knowledgeScope.context==='cashback';
    try {
      if(this.deps.knowledge.retrieveWithStatus){
        const retrieved=await this.deps.knowledge.retrieveWithStatus(knowledgeScope,retrievalQuery);
        knowledge=retrieved.entries;fallback=knowledgeScope.context==='cashback'&&retrieved.status!=='graph_used';
      }else knowledge=await this.deps.knowledge.retrieve(knowledgeScope,retrievalQuery);
    } catch { knowledge = []; }
    const visibleReply=(reply:string)=>fallback?`${CASHBACK_KNOWLEDGE_FALLBACK_NOTICE}\n\n${reply}`:reply;
    const cashback=this.deps.context.descriptor.id==='cashback';
    const acceptedInput=cashback?(captured?.modelData as {acceptedInput?:AssistantAcceptedInput}|undefined)?.acceptedInput:undefined;
    const tools = this.deps.context.tools(); const artifacts: AssistantArtifact[] = [...(captured?.artifacts??[])]; const evidence:UncitedAssistantResponse['evidence'][number][]=captured?[{name:cashback?'cashback_save_draft_answer':'merchant_ads_save_draft',result:captured}]:[];
    let completionRequirement:string|null=null;
    for (let round = 0; round <= 5; round++) {
      // Keep the current turn's tool protocol intact while retaining more short guided answers.
      while(messages.length>40&&historyMessages>0){const count=historyMessages>1&&messages[1].role==='assistant'?2:1;messages.splice(0,count);historyMessages-=count;}
      const state = await this.current(input);
      let response:AssistantModelResult;
      try{response = await this.deps.model.complete({ ...input, step: round, messages: structuredClone(messages), knowledge, tools,...(completionRequirement?{completionRequirement}:{}),
        state: { contextLabel: this.deps.context.descriptor.label, now: this.clock().toISOString(), campaign: state.thread.campaignProgress,...(this.deps.context.checklist?{checklist:this.deps.context.checklist(state.thread.campaignProgress)}:{}),...(acceptedInput?{acceptedInput}:{}) } });}
      catch(error){
        if(safeCode(error)!=='assistant_model_response_invalid')throw error;
        const current=await this.current(input);let reply:string|null=null;
        try{reply=this.deps.context.recoveredResponse?.({message:initial.turn.message,suggestedReply:'',campaign:current.thread.campaignProgress,evidence})??null;}catch{ /* Invalid read evidence cannot support a response. */ }
        if(!reply)throw error;
        return {reply:visibleReply(reply),references:[],artifacts:this.latestArtifacts(artifacts)};
      }
      if (response.toolCalls.length) {
        if (round === 5) throw new AssistantError('assistant_tool_round_limit', 429);
        if (response.toolCalls.length > 5 || response.toolCalls.some(call => !tools.some(t => t.name === call.name))) throw new AssistantError('assistant_tool_forbidden', 403);
        messages.push({ role: 'assistant', content: '', tool_calls: response.toolCalls.map(call => ({ id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } })) });
        for (const call of response.toolCalls) {
          await this.current(input);
          try {
            const resolved = await this.deps.context.execute({ ...input, name: call.name, args: call.args,origin:'model' });
            evidence.push({name:call.name,result:resolved});
            artifacts.push(...resolved.artifacts);
            messages.push({ role: 'tool', tool_call_id: call.id, content: toolContent(resolved.modelData ?? resolved.data, this.deps.context.descriptor.id === 'cashback' && resolved.modelData !== undefined) });
          } catch (error) {
            const code = safeCode(error);
            if (['assistant_forbidden', 'assistant_lease_lost', 'assistant_context_unavailable', 'assistant_outcome_unknown', 'assistant_operation_already_dispatched'].includes(code) || (error as { status?: number })?.status === 403 && code !== 'approval_required') throw error;
            const failure={data:{error:code,completed:false},artifacts:[]};evidence.push({name:call.name,result:failure});
            messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(failure.data) });
          }
        }
        continue;
      }
      const current=await this.current(input);
      if (!response.reply?.trim()) throw new AssistantError('assistant_model_response_invalid', 502);
      if(!completionRequirement&&round<5){
        completionRequirement=this.deps.context.completionRequirement?.({message:initial.turn.message,suggestedReply:response.reply,campaign:current.thread.campaignProgress,evidence})??null;
        if(completionRequirement)continue;
      }
      const guidance={message:initial.turn.message,turnId:input.turnId,suggestedReply:response.reply,campaign:current.thread.campaignProgress,evidence};
      // Current canonical Cashback tool outcomes do not depend on model-owned citation IDs.
      if(this.deps.context.descriptor.id==='cashback'&&this.deps.context.uncitedResponse?.(guidance)){
        const guided=this.deps.context.guidedResponse?.(guidance);
        if(guided)return {reply:visibleReply(guided),references:[],artifacts:this.latestArtifacts(artifacts)};
      }
      let references: AssistantReference[];
      try { references = await this.deps.knowledge.validateReferences(knowledgeScope, response.referenceIds, knowledge); }
      catch { return { reply: visibleReply(unavailable), references: [], artifacts: this.latestArtifacts(artifacts) }; }
      const guided=this.deps.context.guidedResponse?.(guidance);
      if(guided)return {reply:visibleReply(guided),references:[],artifacts:this.latestArtifacts(artifacts)};
      // A question mark or unrelated tool result never validates model-written claims.
      // Without citations the context may emit only its own canonical facts/questions.
      let canonical:string|null=null;
      if(!references.length&&!canonical){try{canonical=this.deps.context.uncitedResponse?.({suggestedReply:response.reply,campaign:current.thread.campaignProgress,evidence})??null;}catch{canonical=null;}}
      if(!references.length&&!canonical&&current.thread.campaignProgress){try{canonical=this.deps.context.recoveredResponse?.({message:initial.turn.message,suggestedReply:'',campaign:current.thread.campaignProgress,evidence})??null;}catch{canonical=null;}}
      if (canonical) return { reply: visibleReply(canonical), references: [], artifacts: this.latestArtifacts(artifacts) };
      const candidate=response.reply, identity=digest(input), campaign=digest(current.thread.campaignProgress);
      const reviewInput={schemaVersion:1,scope:'merchant_assistant',kind:'reply',merchantId:input.scope.merchantId,sessionId:input.threadId,
        contextVersion:digest({turnId:input.turnId,campaign:current.thread.campaignProgress,evidence,knowledge}),candidate,userRequest:initial.turn.message,
        policy:{authority:'backend_only',grantsActions:false,manualApprovalRequired:true,context:input.scope.context,campaign:current.thread.campaignProgress},
        facts:[...knowledge.filter(item=>references.some(ref=>ref.id===item.reference.id&&ref.version===item.reference.version)).map((item,index)=>({id:`source-${index}`,source:'current_published_reference',merchantId:input.scope.merchantId,sessionId:input.threadId,entity:{},value:{reference:item.reference,content:item.content}})),
          ...evidence.map((item,index)=>({id:`tool-${index}`,source:'authorized_tool_outcome',merchantId:input.scope.merchantId,sessionId:input.threadId,entity:{},value:item}))]};
      const decision=await reviewGeneratedText(this.deps.model.review?request=>this.deps.model.review!({...input,request}):undefined,reviewInput);
      if(!decision.allowed||decision.candidate!==candidate||response.reply!==candidate||digest(input)!==identity)
        return {reply:visibleReply(unavailable),references:[],artifacts:this.latestArtifacts(artifacts)};
      const afterReview=await this.current(input);
      if(digest(afterReview.thread.campaignProgress)!==campaign||afterReview.turn.message!==initial.turn.message)
        return {reply:visibleReply(unavailable),references:[],artifacts:this.latestArtifacts(artifacts)};
      try{const fresh=await this.deps.knowledge.validateReferences(knowledgeScope,response.referenceIds,knowledge);
        if(digest(fresh)!==digest(references))throw new Error('stale_references');}
      catch{return {reply:visibleReply(unavailable),references:[],artifacts:this.latestArtifacts(artifacts)};}
      return { reply: visibleReply(candidate), references, artifacts: this.latestArtifacts(artifacts) };
    }
    throw new AssistantError('assistant_tool_round_limit', 429);
  }
  private latestArtifacts(artifacts: AssistantArtifact[]): AssistantArtifact[] {
    const unique = new Map<string, AssistantArtifact>();
    for (const artifact of artifacts) {
      const id = artifact.type === 'campaign' ? artifact.campaign.id : artifact.type === 'generation' ? artifact.generation.id : artifact.type === 'proposal' ? artifact.proposal.id : '';
      unique.set(`${artifact.type}:${id}`, artifact);
    }
    return [...unique.values()];
  }
}
