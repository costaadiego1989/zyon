import type { Policy } from "./settings.js";
export function rotate(policy:Policy,active:Set<string>,last:string|null,assistantId:string|null){
  const members=policy.members;
  const start=members.findIndex(m=>m.id===last)+1;
  const eligible=(m:Policy["members"][number])=>policy.enabled&&!m.paused&&active.has(m.id);
  const direct=policy.mode==="hybrid"?members.find(m=>m.id===assistantId&&eligible(m)):undefined;
  const next=direct??[...members.slice(start),...members.slice(0,start)].find(eligible);
  if(!next)return {last,sellerId:null,rateBps:0,origin:"unassigned"} as const;
  return {last:direct?last:next.id,sellerId:next.id,rateBps:next.rateBps??policy.rateBps,origin:direct?"assisted":"rotation"} as const;
}