export type IntentCategory='SIMPLE'|'COMPLEX'|'UNKNOWN';
export interface IntentDetectionResult {category:IntentCategory;confidence:number;}
export interface ModelRouteDecision {model:'local'|'openai';reason:string;}

export class ModelRouter {
 /** @deprecated Arbitrary language is interpreted by the structured model flow. */
 detectIntent(_message:string):IntentDetectionResult{return{category:'UNKNOWN',confidence:0};}
 route(opts:{intentCategory:IntentCategory;isOverBudget:boolean;conversationLength:number}):ModelRouteDecision{
  if(opts.isOverBudget)return{model:'local',reason:'Budget exhausted; cloud disabled'};
  if(opts.conversationLength>15)return{model:'openai',reason:'Configured context capacity'};
  return{model:'local',reason:'Default configured local capacity'};
 }
}
