import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {digest,qualificationFolder} from './llm-release-qualification.js';

const root=fileURLToPath(new URL('../../../',import.meta.url));
export const qualificationOwnedSource=[
 'apps/api/src/modules/checkout/domain/services/checkout-chat-navigation.ts',
 'apps/api/src/modules/checkout/application/services/checkout-experience.service.ts',
 'apps/api/src/shared/llm/semantic-review.ts',
 'apps/api/src/modules/checkout/application/services/chat-llm-gateway.service.ts',
 'apps/api/src/modules/checkout/application/use-cases/send-chat-message.use-case.ts',
 'apps/api/src/modules/checkout/infrastructure/adapters/checkout-semantic-review.ts',
 'apps/api/src/modules/checkout/application/services/strategy-checkout-chat.service.ts',
 'apps/api/src/modules/checkout/checkout.module.ts',
 'apps/api/src/modules/experiments/application/prompt-preparation-review.service.ts',
 'apps/api/src/modules/experiments/experiments.module.ts',
 'apps/api/src/modules/revenue-manager/application/__tests__/contextual-review.spec.ts',
 'apps/api/src/modules/revenue-manager/application/strategy-execution.integration.spec.ts',
 'apps/api/src/modules/revenue-manager/infrastructure/strategy-chat-publisher.ts',
 'apps/api/src/modules/revenue-manager/infrastructure/strategy-narrative.fixture.ts',
 'apps/api/src/modules/storefront/application/services/product-narration-review.service.ts',
 'apps/api/src/modules/storefront/storefront.module.ts',
 'apps/api/src/modules/experiments/application/contextual-review.spec.ts',
 'apps/api/src/modules/storefront/presentation/http/residual-output-review.spec.ts',
];
export const qualificationNewSource=['apps/api/src/modules/checkout/domain/services/checkout-review-facts.ts',
 'apps/api/src/modules/revenue-manager/infrastructure/__tests__/strategy-narrative.fixture.ts'];
type Snapshot={sourceHead:string;source:Record<string,string>;artifacts:Record<string,string>};
type Inventory={source:string[];artifacts:string[];hash:(file:string)=>string};
const sameSet=(a:string[],b:string[])=>{
 const left=[...a].sort(),right=[...b].sort();
 return left.length===right.length&&new Set(left).size===left.length&&left.every((item,index)=>item===right[index]);
};

export function verifyQualificationInventory(expected:Snapshot,actual:Inventory){
 if(!sameSet(actual.source,[...Object.keys(expected.source),...qualificationNewSource])||!sameSet(actual.artifacts,Object.keys(expected.artifacts)))throw Error('qualification_protected_file_set');
 let unchangedSource=0;
 for(const [file,sha] of Object.entries(expected.source)){
  if(qualificationOwnedSource.includes(file))continue;
  if(actual.hash(file)!==sha)throw Error('qualification_protected_source_bytes');unchangedSource++;
 }
 for(const [file,sha] of Object.entries(expected.artifacts))if(actual.hash(file)!==sha)throw Error('qualification_predecessor_bytes');
 return{sourceFiles:actual.source.length,unchangedSource,ownedSource:actual.source.length-unchangedSource,predecessors:actual.artifacts.length,
  checked:unchangedSource+actual.artifacts.length};
}

export function verifyStateOutsideHandoff(before:string,current:string){
 const outside=(raw:string)=>{
  const value=raw.replaceAll('\r\n','\n'),header='## Handoff',start=value.indexOf(header);
  if(start<0)throw Error('qualification_state_handoff_missing');
  const end=value.indexOf('\n## ',start+header.length);
  return value.slice(0,start+header.length)+value.slice(end<0?value.length:end);
 };
 if(outside(before)!==outside(current))throw Error('qualification_state_decisions_changed');
 return true;
}

export function verifyQualificationScope(){
 const expected=JSON.parse(fs.readFileSync(path.join(qualificationFolder,'protected-baseline.json'),'utf8')) as Snapshot;
 const source=execFileSync('git',['ls-files','-z','--cached','--others','--exclude-standard','--','apps/*/src/**','packages/*/src/**'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
 const artifacts:string[]=[];
 function visit(directory:string){for(const entry of fs.readdirSync(directory,{withFileTypes:true})){
  const file=path.join(directory,entry.name);if(file===qualificationFolder)continue;
  if(entry.isDirectory())visit(file);else if(entry.isFile())artifacts.push(path.relative(root,file).replaceAll('\\','/'));
 }}
 visit(path.join(root,'.specs/features'));
 const result=verifyQualificationInventory(expected,{source,artifacts,hash:file=>digest(fs.readFileSync(path.join(root,file)))});
 const state='.specs/STATE.md',before=execFileSync('git',['show',`${expected.sourceHead}:${state}`],{cwd:root,encoding:'utf8'});
 verifyStateOutsideHandoff(before,fs.readFileSync(path.join(root,state),'utf8'));
 return{...result,decisionsPreserved:true};
}
