import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

const root=fileURLToPath(new URL('../../../',import.meta.url));
export const checkoutCapabilityFolder=path.join(root,'.specs/features/llm-checkout-read-capabilities');
type Snapshot={source:Record<string,string>;predecessors:Record<string,string>};
const ownedExisting=[
 'apps/api/src/modules/checkout/application/use-cases/send-chat-message.use-case.ts',
 'apps/api/src/modules/checkout/infrastructure/adapters/checkout-semantic-review.ts',
 'apps/api/src/modules/checkout/infrastructure/adapters/langgraph-conversation.adapter.ts',
 'apps/api/src/modules/checkout/__tests__/contextual-review.spec.ts',
];
const ownedNew=[
 'apps/api/src/modules/checkout/domain/services/checkout-review-capabilities.ts',
 'apps/api/src/modules/checkout/domain/services/checkout-review-capabilities.spec.ts',
 'apps/api/src/modules/checkout/infrastructure/adapters/read-capabilities.spec.ts',
];
export function loadCheckoutCapabilitySnapshot():Snapshot{return JSON.parse(fs.readFileSync(path.join(checkoutCapabilityFolder,'protected-before.json'),'utf8'));}
export function verifyCheckoutCapabilityScope(expected=loadCheckoutCapabilitySnapshot()){
 const source=execFileSync('git',['ls-files','-z','--cached','--others','--exclude-standard','--','apps/*/src/**','packages/*/src/**'],{cwd:root,encoding:'utf8'}).split('\0').filter(Boolean);
 const expectedSource=[...Object.keys(expected.source),...ownedNew],predecessors:string[]=[];
 const visit=(directory:string)=>{for(const entry of fs.readdirSync(directory,{withFileTypes:true})){
  const full=path.join(directory,entry.name);if(full===checkoutCapabilityFolder)continue;
  if(entry.isDirectory())visit(full);else if(entry.isFile())predecessors.push(path.relative(root,full).replaceAll('\\','/'));
 }};
 visit(path.join(root,'.specs/features'));
 if(JSON.stringify(source.sort())!==JSON.stringify(expectedSource.sort())||JSON.stringify(predecessors.sort())!==JSON.stringify(Object.keys(expected.predecessors).sort()))throw Error('checkout_capability_protected_file_set_changed');
 let unchanged=0;
 for(const [file,sha] of Object.entries(expected.source)){
  if(ownedExisting.includes(file))continue;
  if(createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')!==sha)throw Error('checkout_capability_protected_bytes_changed');unchanged++;
 }
 for(const [file,sha] of Object.entries(expected.predecessors))if(createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex')!==sha)throw Error('checkout_capability_protected_bytes_changed');
 return{sourceFiles:source.length,unchangedSourceFiles:unchanged,ownedSourceFiles:ownedExisting.length+ownedNew.length,predecessors:predecessors.length,checked:unchanged+predecessors.length};
}
