import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {writeRegexInventory} from './llm-regex-inventory.mjs';

const root=fileURLToPath(new URL('../../../',import.meta.url));
const signatures=['chat/completions','/v1/responses','generateStructuredText','generateReviewedDraft','configuredDraftCompletion','reviewGeneratedText',
 'model.complete','model.review','provider.chat','generateSalesReply','AssistantModelPort','ChatCompletionPort','StructuredCompletion'];
const excluded=new Set(['node_modules','dist','build','coverage','.next','tests','__tests__','__test__','e2e','seeds']);
export const closureArchives=[
 '.specs/features/llm-expanded-audit-20261201/audit.md',
 '.specs/features/llm-expanded-improvements/proofs.md','.specs/features/llm-expanded-improvements/verification.md',
 '.specs/features/llm-source-context-continuation/audit.json','.specs/features/llm-source-context-continuation/inventory-current.json',
 '.specs/features/llm-native-fallback-context/audit.json','.specs/features/llm-native-fallback-context/proofs.md',
 '.specs/features/llm-reviewed-objection-context/audit.json','.specs/features/llm-reviewed-objection-context/proofs.md',
 '.specs/features/llm-reviewed-objection-context/verification.md',
];
export function closureArchiveHashes(){return closureArchives.map(file=>({file,sha256:fs.existsSync(path.join(root,file))?createHash('sha256').update(fs.readFileSync(path.join(root,file))).digest('hex'):null}));}
export function discoverModelSurfaces(){
 const result=[];
 const walk=dir=>{for(const item of fs.readdirSync(dir,{withFileTypes:true})){
  const full=path.join(dir,item.name);
  if(item.isDirectory()&&!excluded.has(item.name))walk(full);
  else if(item.isFile()&&/\.(?:ts|tsx|js|mjs|mts|cts)$/.test(item.name)&&!/(?:\.spec\.|\.test\.|-spec\.|\.fixture\.|test-runner|\.d\.ts$)/.test(item.name)){
   const source=fs.readFileSync(full,'utf8'),matched=signatures.filter(value=>source.includes(value));
   if(matched.length)result.push({file:path.relative(root,full).replaceAll('\\','/'),signatures:matched,sha256:createHash('sha256').update(source).digest('hex')});
  }
 }};
 for(const group of ['apps','packages'])for(const item of fs.readdirSync(path.join(root,group),{withFileTypes:true})){
  const source=path.join(root,group,item.name,'src');if(item.isDirectory()&&fs.existsSync(source))walk(source);
 }
 return result.sort((a,b)=>a.file.localeCompare(b.file));
}
export function closureAudit({persist=false}={}){
 const registry=JSON.parse(fs.readFileSync(new URL('./llm-audit-surface-registry.json',import.meta.url),'utf8'));
 const dispositions=registry.groups.flatMap(group=>group.files.map(file=>({file,group:group.id,control:group.control,effect:group.effect,proof:group.proof})));
 const assigned=new Map(dispositions.map(row=>[row.file,row])),discovered=discoverModelSurfaces(),inventory=writeRegexInventory();
 const historicalPath='.specs/features/llm-expanded-improvements/proofs.md',historicalFile=path.join(root,historicalPath);
 const historical=fs.existsSync(historicalFile)?fs.readFileSync(historicalFile,'utf8'):null;
 const historicalChecks=historical===null?null:Object.fromEntries(historical.split('\n').filter(line=>/^\| C\d+ \|/.test(line)).map(line=>{const columns=line.split('|').map(value=>value.trim());return[columns[1],columns.at(-2)];}));
 const report={schemaVersion:1,revision:execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim(),
  baseline:'8cace73edc9f7b0ea8b074320fa16cb02e917467',evidence:'source_consumer_dispositions_and_controlled_native_contracts',semanticAccuracy:'not_evaluated',
  discovery:{method:'Explicit text signatures across every apps/*/src and packages/*/src, followed by manual consumer tracing. Technical signatures are discovery only.',sourceFilesScanned:inventory.sourceFilesScanned,discoveredFiles:discovered.length,unreviewed:discovered.filter(row=>!assigned.has(row.file))},
  dispositions:dispositions.map(row=>({...row,present:fs.existsSync(path.join(root,row.file)),proofPresent:fs.existsSync(path.join(root,row.proof)),proofIsLocationNotExecution:true})),
  discovered,originalFindings:Array.from({length:19},(_,index)=>({id:`R${index+1}`,check:`C${index+1}`,
   status:historicalChecks?.[`C${index+1}`]==='pass'?'closed_in_predecessor':'historical_proof_unavailable',
   historicalProof:historicalPath,historicalResult:historicalChecks?.[`C${index+1}`]??null,
   closure:'Historical revision-bound proof, not a replacement for current consumer tests or model quality evaluation.'})),
  confirmedOpenFindings:[],
  inventory:{sourceDigest:inventory.sourceDigest,sourceFilesScanned:inventory.sourceFilesScanned,regexOccurrences:inventory.occurrences,occurrencesAreDefects:false,
   syntaxOccurrencesOutsideTracedConsumers:inventory.files.filter(row=>!assigned.has(row.file)).reduce((sum,row)=>sum+row.count,0),
   outsideConsumerSyntaxIsSemanticClosure:false,reviewedConsumerSyntax:inventory.files.filter(row=>assigned.has(row.file)).map(row=>({file:row.file,count:row.count,records:row.records}))},
  archives:closureArchiveHashes(),
  limits:['Source discovery does not resolve every runtime alias, dynamic import, generated deployment or external service.',
   'Manual dispositions distinguish native technical grammar, untrusted proposals, transport metadata and contextual review. JSON shape alone is never semantic correctness.',
   'Regex outside traced AI consumers is not automatically certified or classified as defective; this is closure of confirmed AI findings, not a whole-application security certification.',
   'Controlled human-labelled completions prove enforcement only. Actual provider/model accuracy, independent human-labelled quality evaluation and deployment were not run.',
   'Co-located SQL integration examples remain source evidence unless explicitly executed against an owned loopback fixture. No remote DB, paid model, buyer message, push or deploy.']};
 if(persist){const folder=path.join(root,'.specs/features/llm-audit-closure');fs.mkdirSync(folder,{recursive:true});
  // Completed evidence is write-once. Later suites receive the fresh in-memory
  // inventory without replacing an earlier revision's archived receipt.
  for(const [name,value] of [['audit.json',report],['inventory-current.json',inventory]]){
   const target=path.join(folder,name);if(!fs.existsSync(target))fs.writeFileSync(target,JSON.stringify(value,null,2)+'\n',{flag:'wx'});
  }}
 return report;
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const report=closureAudit({persist:true});process.stdout.write(JSON.stringify({revision:report.revision,discovered:report.discovery.discoveredFiles,dispositions:report.dispositions.length,unreviewed:report.discovery.unreviewed,open:report.confirmedOpenFindings,inventory:report.inventory.regexOccurrences,semanticAccuracy:report.semanticAccuracy})+'\n');
}
