import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {openSync,readSync,closeSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {SERVICE_RELEASE_CHECKS,verifyServiceReleaseManifest,type ServiceReleaseRuntimeFacts} from '../src/shared/bookings/service-release-manifest.js';
import {parseActivationTap,parseActivationPlaywright} from './service-activation-release-producer.mjs';

const root=fileURLToPath(new URL('../../../',import.meta.url));
export const linuxEvidenceDirectory=resolve(root,'.specs/features/llm-production-qualification-20261203/linux-artifact');
const sha=(bytes:Buffer|string)=>createHash('sha256').update(bytes).digest('hex');
const json=(path:string)=>JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
function fileSha(path:string){
 const fd=openSync(path,'r'),buffer=Buffer.allocUnsafe(1024*1024),hash=createHash('sha256');
 try{let length;while((length=readSync(fd,buffer,0,buffer.length,null))>0)hash.update(buffer.subarray(0,length));return hash.digest('hex');}finally{closeSync(fd);}
}

const targets=['api','storefront','dashboard','widget-v2'] as const;
// These receipt readers and handoff text do not enter the Linux application.
// Every other tracked file must match the actual build commit, including configs,
// original tests, migration SQL, scripts, frontends and dependency declarations.
const qualificationOnlyFiles=new Set(['.specs/STATE.md','apps/api/tests/llm-release-linux-evidence.ts',
 'apps/api/tests/llm-release-linux-evidence.spec.ts']);

export function verifyLinuxMetadata(manifest:unknown,runtime:ServiceReleaseRuntimeFacts,transport:any,validation:any){
 assert.equal(verifyServiceReleaseManifest(manifest,runtime).kind,'verified','qualification_linux_manifest_invalid');
 assert.equal(transport.sourceRevision,runtime.sourceRevision,'qualification_linux_revision');
 assert.equal(transport.sourceInputSha256,runtime.sourceInputSha256,'qualification_linux_source');
 assert.equal(transport.apiPayloadSha256,runtime.apiPayloadSha256,'qualification_linux_payload');
 assert.deepEqual(transport.nodeRuntime,{platform:'linux',arch:'x64',nodeVersion:'v22.23.5',nodeAbi:'127'},'qualification_linux_runtime');
 assert.equal(transport.targetEnvironment,'production');
 assert.equal(validation.version,1);assert.equal(validation.sourceRevision,runtime.sourceRevision);
 assert.equal(validation.deploymentPerformed,false);assert.equal(validation.remoteDatabaseChanged,false);
 assert.deepEqual(validation.images.map((row:any)=>row.target).sort(),[...targets].sort(),'qualification_linux_all_images');
 for(const row of validation.images){
  assert.match(row.imageId,/^sha256:[a-f0-9]{64}$/);assert.equal(row.buildExitCode,0,'qualification_linux_image_build_failed');
  assert.equal(row.verifyExitCode,0,'qualification_linux_image_verify_failed');
  assert.equal(row.revision,runtime.sourceRevision);assert.equal(row.owner,'85b42f4cd2db');
 }
 return true;
}

/** Rechecks completed local Linux work. It never invokes a model, builds an
 * attestation from caller booleans, or claims a local artifact is deployed. */
export function verifyLinuxReleaseEvidence(directory=linuxEvidenceDirectory){
 const runtime=json(resolve(directory,'runtime.json')) as ServiceReleaseRuntimeFacts;
 const manifestBytes=readFileSync(resolve(directory,'manifest.json')),manifest=JSON.parse(manifestBytes.toString('utf8'));
 const transport=json(resolve(directory,'transport.json')),validation=json(resolve(directory,'image-validation.json'));
 verifyLinuxMetadata(manifest,runtime,transport,validation);
 const startup=json(resolve(directory,'storefront-http-startup.json'));
 assert.equal(startup.sourceRevision,runtime.sourceRevision);assert.equal(startup.owner,'85b42f4cd2db');
 assert.equal(startup.imageId,validation.images.find((row:any)=>row.target==='storefront').imageId);
 assert.equal(startup.user,'node');assert.equal(startup.network,'none');assert.equal(startup.cleanupRemaining,0);assert.equal(startup.deploymentPerformed,false);
 const health=json(resolve(directory,'images/storefront-http.probe.stdout.log'));
 assert.deepEqual(startup.response,health);assert.equal(health.status,200);assert.deepEqual(health.body,{status:'ok',service:'storefront'});
 assert.ok(health.cacheControl.split(',').map((part:string)=>part.trim()).includes('no-store'));
 for(const operation of ['create','start','probe','logs','cleanup']){
  const invocation=json(resolve(directory,'images/storefront-http.'+operation+'.invocation.json'));
  assert.equal(invocation.exitCode,0);assert.equal(invocation.signal,null);
 }
 assert.equal(sha(manifestBytes),transport.manifestSha256,'qualification_linux_manifest_bytes');
 const git=(args:string[])=>execFileSync('git',args,{cwd:root,maxBuffer:16_000_000});
 git(['merge-base','--is-ancestor',runtime.sourceRevision,'HEAD']);
 for(const [args,message] of [
  [['diff','--name-only',runtime.sourceRevision,'HEAD','--'],'qualification_linux_current_source_changed'],
  [['diff','--name-only','HEAD','--'],'qualification_linux_dirty_source'],
 ] as const){
  const changed=git([...args]).toString().split(/\r?\n/).filter(Boolean);
  assert.ok(changed.every(file=>qualificationOnlyFiles.has(file)),message+':'+changed.filter(file=>!qualificationOnlyFiles.has(file)).join(','));
 }
 const sealed=json(resolve(directory,'build/sealed-release.json'));
 assert.equal(sealed.revision,runtime.sourceRevision);assert.equal(sealed.targetEnvironment,'production');
 assert.equal(sealed.apiPayloadSha256,runtime.apiPayloadSha256);assert.equal(sealed.sourceInputSha256,runtime.sourceInputSha256);
 assert.equal(sealed.manifestSha256,transport.manifestSha256);
 assert.equal(sha(readFileSync(resolve(directory,'build/business-rag-evaluation-report.json'))),manifest.ragEvaluation.rawEvidenceSha256);
 const compilerInputs=json(resolve(directory,'build/compiler-inputs.json'));
 const checkedBuild=json(resolve(directory,'build/checked-api-build.json'));
 assert.equal(checkedBuild.version,1);assert.equal(checkedBuild.checked,true);assert.equal(checkedBuild.buildExitCode,0);
 assert.match(compilerInputs.inputSha256,/^[a-f0-9]{64}$/);assert.equal(checkedBuild.inputSha256,compilerInputs.inputSha256);
 assert.deepEqual(checkedBuild.compilerCoverage,compilerInputs.compilerCoverage);
 const standaloneRaw=readFileSync(resolve(directory,'build/standalone-widget.browser.json'));
 const standaloneResult=parseActivationPlaywright(standaloneRaw.toString('utf8'));
 assert.equal(standaloneResult.executed,1);assert.equal(standaloneResult.passed,1);
 assert.equal(sha(standaloneRaw),sealed.standaloneBrowserRawSha256);
 const standaloneObservation=readFileSync(resolve(directory,'build/standalone-widget-observation.json'));
 assert.equal(sha(standaloneObservation),sealed.standaloneObservationSha256);
 const standalone=JSON.parse(standaloneObservation.toString('utf8'));
 assert.equal(standalone.frontendId,'widget-app');assert.equal(standalone.sourceRevision,runtime.sourceRevision);
 assert.equal(standalone.releasePayloadSha256,runtime.apiPayloadSha256);assert.equal(standalone.responseStatus,200);
 assert.deepEqual(transport.supplementalArtifacts,[{id:'widget-app',artifactSha256:standalone.artifactSha256,
  observationSha256:sha(standaloneObservation),browserRawSha256:sha(standaloneRaw)}]);
 for(const name of ['build-process','lint-process']){
  const process=json(resolve(directory,name+'.json'));
  assert.equal(process.exitCode,0,'qualification_linux_original_command_failed');assert.equal(process.sourceRevision,runtime.sourceRevision);
 }
 const commands=['api-capture','api-build','cashback-seed-build','api-record','api-types','native-llm-strategy-sql','native-service-selection-regression',
  'local-embedding-inference','graph-embedding-inference','widget-typecheck','widget-build','widget-standalone-build','widget-frame-config',
  'dashboard-typecheck','dashboard-build','storefront-typecheck','storefront-build','release-source-contracts','native-service-read-telemetry-regression',
  'release-migration-byte-contract','validation-boundary-contracts','storefront-library-resolution-qualification','standalone-widget-browser'];
 for(const name of [...commands,...SERVICE_RELEASE_CHECKS.map(check=>check.id)]){
  const invocation=json(resolve(directory,'build',name+'.invocation.json'));
  assert.equal(invocation.exitCode,0,'qualification_linux_failed:'+name);assert.equal(invocation.signal,null);
  assert.ok(invocation.argv.length>1);assert.ok(!invocation.argv.some((arg:string)=>arg.startsWith('--test-name-pattern')||arg.startsWith('--grep')));
  readFileSync(resolve(directory,'build',name+'.stdout.log'));
 }
 const strategy=json(resolve(directory,'strategy-sql/result.json'));
 assert.equal(strategy.version,1);assert.equal(strategy.sourceRevision,runtime.sourceRevision);assert.equal(strategy.sourceClean,true);
 assert.equal(strategy.kind,'identified_schema_plus_actual_guards_not_full_history_replay');
 assert.equal(strategy.profile,'pgvector16');assert.equal(strategy.network,'none');assert.equal(strategy.transport,'loopback-exec');
 assert.equal(strategy.providerInferenceEnabled,false);assert.equal(strategy.exitCode,0);
 assert.equal(strategy.triggerCount,64);assert.equal(strategy.paymentCheckCount,1);
 assert.deepEqual(strategy.databaseSettings,{maxWal:'64MB',minWal:'32MB',checkpointTimeout:'30s',fsync:'on',synchronousCommit:'on'});
 assert.deepEqual(strategy.cleanup,{remainingContainers:0,bridge:{listening:false,sockets:0,children:0}});
 const guardBytes=git(['show',runtime.sourceRevision+':apps/api/tests/fixtures/llm-strategy/sql-guards.json']);
 const guardManifest=JSON.parse(guardBytes.toString('utf8'));
 assert.equal(strategy.guardManifestSha256,sha(guardBytes));
 assert.equal(strategy.baselineRevision,guardManifest.baselineRevision);
 assert.equal(strategy.baselineSchemaSha256,sha(git(['show',runtime.sourceRevision+':apps/api/tests/fixtures/llm-strategy/schema-before-review.prisma'])));
 assert.equal(strategy.testSourceSha256,sha(git(['show',runtime.sourceRevision+':'+strategy.testFile])));
 assert.equal(strategy.guards.length,116);assert.ok(strategy.guards.every((row:any)=>row.exitCode===0));
 const guards=['view','function','check','trigger'].flatMap(kind=>guardManifest.objects.filter((row:any)=>row.kind===kind));
 for(const [index,item] of guards.entries()){
  const recorded=strategy.guards[index];
  assert.deepEqual(recorded,{kind:item.kind,identity:item.identity,migration:item.migration,sourceSha256:item.sourceSha256,sqlSha256:item.sqlSha256,exitCode:0});
  const invocation=json(resolve(directory,'strategy-sql/guards/'+String(index).padStart(3,'0')+'.invocation.json'));
  assert.equal(invocation.exitCode,0);assert.equal(invocation.signal,null);
 }
 assert.equal(strategy.migrations.length,1);assert.equal(strategy.migrations[0].id,'20261201130000_strategy_semantic_review_budget');
 assert.equal(strategy.migrations[0].sha256,sha(git(['show',runtime.sourceRevision+':apps/api/prisma/migrations/'+strategy.migrations[0].id+'/migration.sql'])));
 assert.equal(strategy.migrations[0].exitCode,0);
 const sqlRaw=readFileSync(resolve(directory,'strategy-sql/full-strategy-suite.stdout.log'));
 assert.equal(strategy.rawOutputSha256,sha(sqlRaw));assert.equal(strategy.executed,322);assert.equal(strategy.passed,322);
 const sqlResult=parseActivationTap(sqlRaw.toString('utf8'));assert.equal(sqlResult.executed,322);assert.equal(sqlResult.passed,322);
 const sqlInvocation=json(resolve(directory,'strategy-sql/full-strategy-suite.invocation.json'));
 assert.equal(sqlInvocation.exitCode,0);assert.equal(sqlInvocation.signal,null);
 assert.ok(!sqlInvocation.argv.some((arg:string)=>arg.startsWith('--test-name-pattern')));
 const sqlParent=readFileSync(resolve(directory,'build/native-llm-strategy-sql.stdout.log'),'utf8');
 assert.ok(sqlParent.includes('NATIVE_LLM_STRATEGY_SQL_RESULT .cache/llm-strategy-sql-'+strategy.runId+'/result.json'));
 for(const required of SERVICE_RELEASE_CHECKS){
  const receipt=json(resolve(directory,'build',required.id+'.receipt.json'));
  const raw=readFileSync(resolve(directory,'build',required.origin==='served_browser'?'buyer-coexistence.browser.json':required.id+'.stdout.log'));
  assert.equal(receipt.rawOutputSha256,sha(raw));assert.equal(receipt.sourceRevision,runtime.sourceRevision);
  assert.equal(receipt.releaseSourceInputSha256,runtime.sourceInputSha256);assert.equal(receipt.releasePayloadSha256,runtime.apiPayloadSha256);
  assert.equal(receipt.completed,true);assert.equal(receipt.exitCode,0);assert.equal(receipt.fixtureOnly,false);
  const result=required.origin==='served_browser'?parseActivationPlaywright(raw.toString('utf8')):parseActivationTap(raw.toString('utf8'));
  const proof=manifest.proofs.find((row:any)=>row.id===required.id);
  assert.equal(proof.executed,result.executed);assert.equal(proof.passed,result.passed);assert.equal(proof.rawEvidenceSha256,sha(raw));
 }
 const contexts=json(resolve(directory,'bundle/contexts.json'));
 const inventory=json(resolve(directory,'bundle/transport-inventory.json'));
 assert.equal(contexts.sourceRevision,runtime.sourceRevision);assert.equal(contexts.targetEnvironment,'production');
 assert.equal(inventory.sourceRevision,runtime.sourceRevision);assert.equal(inventory.apiPayloadSha256,runtime.apiPayloadSha256);
 assert.equal(inventory.sourceInputSha256,runtime.sourceInputSha256);assert.equal(inventory.manifestSha256,transport.manifestSha256);
 assert.equal(inventory.fileInventorySha256,sha(JSON.stringify(inventory.files)));
 assert.equal(inventory.payloadArchiveSha256,contexts.contexts.api.archiveSha256);
 for(const row of validation.images){
  const context=contexts.contexts[row.target];assert.ok(context);
  assert.equal(context.archive,row.target==='dashboard'?'dashboard.tar.gz':row.target==='widget-v2'?'widget-app.tar.gz':'payload.tar.gz');
  assert.equal(context.template,'templates/'+row.target+'.Dockerfile');
  assert.equal(row.verifyStdout,'images/'+row.target+'.verify.stdout.log');
  assert.equal(fileSha(resolve(directory,'bundle',context.archive)),context.archiveSha256,'qualification_linux_archive_changed');
  assert.equal(fileSha(resolve(directory,'bundle',context.template)),context.templateSha256,'qualification_linux_template_changed');
  assert.equal(row.archiveSha256,context.archiveSha256);assert.equal(row.templateSha256,context.templateSha256);
  for(const operation of ['build','verify']){
   const invocation=json(resolve(directory,'images/'+row.target+'.'+operation+'.invocation.json'));
   assert.equal(invocation.exitCode,0);assert.equal(invocation.signal,null);
   assert.equal(invocation.argv[0],'docker');assert.equal(invocation.argv[1],operation==='build'?'build':'run');
   assert.ok(invocation.argv.includes(operation==='build'?row.tag:row.imageId));
   if(operation==='verify')assert.equal(invocation.argv[invocation.argv.indexOf('--network')+1],'none');
  }
  const output=readFileSync(resolve(directory,row.verifyStdout),'utf8');
  if(row.target==='api'||row.target==='storefront')assert.ok(output.includes('VERIFIED_SAME_RELEASE_PAYLOAD '+runtime.sourceRevision+' '+runtime.apiPayloadSha256));
  else{
   assert.ok(output.includes('index.html: OK'));assert.ok(!output.includes('FAILED'));
   assert.equal(row.runtimeHttp.healthStatus,200);assert.equal(row.runtimeHttp.network,'none');assert.equal(row.runtimeHttp.cleanupRemaining,0);
   assert.equal(readFileSync(resolve(directory,'images/'+row.target+'.runtime-ready.stdout.log'),'utf8'),'ok\n');
   const statusLine=readFileSync(resolve(directory,'images/'+row.target+'.runtime-ready.stderr.log'),'utf8').split('\n').map(line=>line.trim()).filter(line=>line.startsWith('HTTP/')).at(-1);
   assert.equal(Number(statusLine?.split(' ')[1]),200);
   assert.equal(sha(readFileSync(resolve(directory,'images/'+row.target+'.runtime-index.stdout.log'))),row.runtimeHttp.indexSha256);
   assert.equal(row.runtimeHttp.indexSha256,inventory.staticArtifacts[row.target].files.find((file:any)=>file.path==='index.html').sha256);
   for(const operation of ['runtime-start','runtime-ready','runtime-index','runtime-cleanup']){
    const invocation=json(resolve(directory,'images/'+row.target+'.'+operation+'.invocation.json'));
    assert.equal(invocation.exitCode,0);assert.equal(invocation.signal,null);
   }
  }
 }
 return {sourceRevision:runtime.sourceRevision,sourceInputSha256:runtime.sourceInputSha256,apiPayloadSha256:runtime.apiPayloadSha256,
  criticalFamilies:SERVICE_RELEASE_CHECKS.length,images:targets.length,localLinux:true,deploymentPerformed:false};
}
