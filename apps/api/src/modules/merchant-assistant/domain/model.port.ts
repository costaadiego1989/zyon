import type {AssistantScope} from './assistant.port.js';
import type {RetrievedAssistantKnowledge} from './knowledge.port.js';
import type {AssistantCampaignProgress} from '@zyon/shared-types';
import type { OpenRouterChatRequest, OpenRouterChatResult } from '@zyon/conversation-engine';

export interface AssistantModelMessage {
  role:'user'|'assistant'|'tool';content:string;tool_call_id?:string;
  tool_calls?:Array<{id:string;type:'function';function:{name:string;arguments:string}}>;
}
export interface AssistantToolDescriptor {name:string;description:string;inputSchema:Record<string,unknown>;}
export interface AssistantAcceptedInput {field:string;saved:boolean;reply:string;error?:string;nextStep:{field:string;prompt:string;completed:number;total:number}|null;}
export interface AssistantModelInput {
  scope:AssistantScope;threadId:string;turnId:string;leaseToken:string;
  messages:AssistantModelMessage[];knowledge:RetrievedAssistantKnowledge[];tools:AssistantToolDescriptor[];
  state?:{contextLabel:string;now:string;campaign:AssistantCampaignProgress|null;checklist?:Record<string,unknown>;acceptedInput?:AssistantAcceptedInput};
  /** Server-selected orchestration step, scoped to this durable turn. */
  step?:number;
  /** Trusted server orchestration, separate from catalog and campaign data. */
  completionRequirement?:string;
  /** Server-only purpose. Never taken from a merchant tool argument. */
  purpose?:'chat'|'daily_analysis'|'opportunity_planning'|'semantic_review';
  /** Internal review transport only, selected by the server's review method. */
  reviewRequest?: OpenRouterChatRequest;
}
export interface AssistantModelUsage { provider:string;model:string;inputTokens:number;cachedInputTokens:number|null;outputTokens:number; }
export interface AssistantModelResult {
  reply:string|null;referenceIds:string[];
  toolCalls:Array<{id:string;name:string;args:Record<string,unknown>}>;
  providerRequestId:string|null;costMicros:bigint;
  usage?:AssistantModelUsage;
}
export interface AssistantModelPort {
  complete(input:AssistantModelInput):Promise<AssistantModelResult>;
  review?(input:Pick<AssistantModelInput,'scope'|'threadId'|'turnId'|'leaseToken'> & {request:OpenRouterChatRequest}):Promise<OpenRouterChatResult|null>;
}
export interface AssistantTokenRates {
  inputMicrosPerMillion:bigint;outputMicrosPerMillion:bigint;
  cachedMicrosPerMillion?:bigint;cacheWriteMicrosPerMillion?:bigint;
}
