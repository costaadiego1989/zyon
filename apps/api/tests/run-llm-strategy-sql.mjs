import assert from 'node:assert/strict';
import {spawn,execFileSync} from 'node:child_process';
import {readFileSync,readdirSync,mkdirSync,writeFileSync,openSync,closeSync} from 'node:fs';
import {resolve,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createDisposablePostgres} from './local-disposable-postgres.mjs';
import {migrationCli} from './service-migration-bootstrap.mjs';
import {constructionOnlyEnvironment} from './nest-construction-only.guards.mjs';
import {projectStrategyGuards,sqlSha,strategySqlBaseline,strategySqlSchemaSha,strategySqlMigrations} from './llm-strategy-sql-guards.mjs';
import {parseActivationTap} from './service-activation-release-producer.mjs';

const root=fileURLToPath(new URL('../../../',import.meta.url));
const testFile='apps/api/src/modules/revenue-manager/application/strategy-execution.integration.spec.ts';
const json=(path,value)=>writeFileSync(path,JSON.stringify(value,null,2)+'\n',{flag:'wx'});
const git=args=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();

async function main(){
  assert.deepEqual(process.argv.slice(2),['--owned-local'],'explicit_owned_local_strategy_sql_required');
  assert.equal(process.platform,'linux');assert.equal(process.arch,'x64');
  const sourceRevision=git(['rev-parse','HEAD']);assert.match(sourceRevision,/^[a-f0-9]{40}$/);
  assert.equal(git(['status','--porcelain','--untracked-files=no']),'','strategy_sql_clean_source_required');
  for(const directory of [root,resolve(root,'apps/api')])
    assert.ok(readdirSync(directory).every(name=>name!=='.env'&&(!name.startsWith('.env.')||name.endsWith('.example'))),
      'strategy_sql_env_files_forbidden');
  const environment=constructionOnlyEnvironment(process.env);
  const migrationRoot=resolve(root,'apps/api/prisma/migrations');
  const fixtureRoot=resolve(root,'apps/api/tests/fixtures/llm-strategy');
  const manifestBytes=readFileSync(resolve(fixtureRoot,'sql-guards.json'));
  const manifest=JSON.parse(manifestBytes.toString('utf8'));
  const guards=projectStrategyGuards(manifest,id=>readFileSync(resolve(migrationRoot,id,'migration.sql')),
    readdirSync(migrationRoot,{withFileTypes:true}).filter(row=>row.isDirectory()).map(row=>row.name));
  const baseline=readFileSync(resolve(fixtureRoot,'schema-before-review.prisma'));
  assert.equal(sqlSha(baseline),strategySqlSchemaSha,'strategy_sql_identified_schema_changed');
  const db=await createDisposablePostgres({transport:'loopback-exec',profile:'pgvector16'});
  const directory=resolve(root,'.cache/llm-strategy-sql-'+db.runId);mkdirSync(directory);mkdirSync(resolve(directory,'guards'));
  const state={version:1,kind:'identified_schema_plus_actual_guards_not_full_history_replay',sourceRevision,sourceClean:true,
    baselineRevision:strategySqlBaseline,baselineSchemaSha256:sqlSha(baseline),guardManifestSha256:sqlSha(manifestBytes),
    testFile,testSourceSha256:sqlSha(readFileSync(resolve(root,testFile))),runId:db.runId,
    profile:db.profile,network:db.network,transport:db.transport,providerInferenceEnabled:false,guards:[],migrations:[]};
  async function run(name,argv,input,env=environment){
    const out=openSync(resolve(directory,name+'.stdout.log'),'wx'),err=openSync(resolve(directory,name+'.stderr.log'),'wx');
    let result;
    try{
      const child=spawn(argv[0],argv.slice(1),{cwd:root,env,stdio:[input?'pipe':'ignore',out,err]});
      if(input)child.stdin.end(input);
      result=await new Promise((yes,no)=>{child.once('error',no);child.once('close',(exitCode,signal)=>yes({exitCode,signal}));});
    }finally{closeSync(out);closeSync(err);}
    json(resolve(directory,name+'.invocation.json'),{argv,...result});
    assert.equal(result.exitCode,0,'strategy_sql_command_failed:'+name);assert.equal(result.signal,null);
  }
  try{
    const owned=await db.inspectOwned();assert.equal(owned.exists,true);assert.equal(owned.runId,db.runId);
    // Keep the disposable 256MB tmpfs bounded without disabling durability.
    await db.sql("ALTER SYSTEM SET min_wal_size='32MB'");await db.sql("ALTER SYSTEM SET max_wal_size='64MB'");
    await db.sql("ALTER SYSTEM SET checkpoint_timeout='30s'");await db.sql('SELECT pg_reload_conf();');
    state.databaseSettings={maxWal:await db.sql('SHOW max_wal_size;'),minWal:await db.sql('SHOW min_wal_size;'),
      checkpointTimeout:await db.sql('SHOW checkpoint_timeout;'),fsync:await db.sql('SHOW fsync;'),synchronousCommit:await db.sql('SHOW synchronous_commit;')};
    assert.equal(state.databaseSettings.maxWal,'64MB');assert.equal(state.databaseSettings.minWal,'32MB');
    assert.equal(state.databaseSettings.checkpointTimeout,'30s');
    assert.equal(state.databaseSettings.fsync,'on');assert.equal(state.databaseSettings.synchronousCommit,'on');
    await db.sql(`CREATE TABLE synthetic_native_marker(run_id text PRIMARY KEY); INSERT INTO synthetic_native_marker VALUES ('${db.runId}');`);
    const ddl=await migrationCli(db,['migrate','diff','--from-empty','--to-schema-datamodel',resolve(fixtureRoot,'schema-before-review.prisma'),'--script']);
    writeFileSync(resolve(directory,'canonical-schema.sql'),ddl.stdout,{flag:'wx'});state.canonicalDdlSha256=sqlSha(ddl.stdout);await db.sql(ddl.stdout);
    for(const [index,{item,statement}] of guards.entries()){
      await run('guards/'+String(index).padStart(3,'0'),['docker','exec','--interactive',owned.id,'psql','-X','-v','ON_ERROR_STOP=1',
        '--username','postgres','--dbname','storefront_synthetic','--file','-'],statement);
      state.guards.push({kind:item.kind,identity:item.identity,migration:item.migration,sourceSha256:item.sourceSha256,sqlSha256:item.sqlSha256,exitCode:0});
    }
    for(const id of strategySqlMigrations){
      const migration=readFileSync(resolve(migrationRoot,id,'migration.sql'));
      assert.deepEqual(migration,readFileSync(resolve(root,'apps/api/prisma/deploy-migrations',id,'migration.sql')));
      await run('actual-'+id,['docker','exec','--interactive',owned.id,'psql','-X','-v','ON_ERROR_STOP=1',
      '--username','postgres','--dbname','storefront_synthetic','--file','-'],migration);
      state.migrations.push({id,sha256:sqlSha(migration),exitCode:0});
    }
    await db.sql(`CREATE TABLE llm_execution_owner(marker text PRIMARY KEY); INSERT INTO llm_execution_owner VALUES ('${db.runId}');`);
    const delta=await migrationCli(db,['migrate','diff','--from-url',db.prismaUrl,'--to-schema-datamodel','prisma/schema.prisma','--script']);
    writeFileSync(resolve(directory,'schema-diff.sql'),delta.stdout,{flag:'wx'});
    const clean=delta.stdout.split('\n').filter(line=>!line.trim().startsWith('--')).join('\n').trim();
    assert.equal(clean,'DROP TABLE "llm_execution_owner";\n\nDROP TABLE "synthetic_native_marker";','strategy_sql_business_schema_drift');
    state.triggerCount=Number(await db.sql('SELECT count(*) FROM pg_trigger WHERE NOT tgisinternal;'));assert.equal(state.triggerCount,80);
    const schedulerTriggers=await db.sql(`SELECT string_agg(tgname, ',' ORDER BY tgname)
      FROM pg_trigger WHERE NOT tgisinternal AND tgenabled = 'O' AND tgname LIKE 'recovery_%_event';`);
    assert.equal(schedulerTriggers,'recovery_attempt_event,recovery_checkout_event,recovery_order_event,recovery_paid_event,recovery_reminder_event,recovery_seed_event,recovery_settings_event,recovery_shared_event,recovery_storefront_event,recovery_version_event,recovery_wa_event');
    const newTriggers=await db.sql(`SELECT string_agg(tgname, ',' ORDER BY tgname)
      FROM pg_trigger WHERE NOT tgisinternal AND tgenabled = 'O' AND tgname IN
        ('journey_checkout_deleted','journey_cart_deleted','journey_conversation_deleted','journey_whatsapp_conversations_deleted','recovery_template_immutable');`);
    assert.equal(newTriggers,'journey_cart_deleted,journey_checkout_deleted,journey_conversation_deleted,journey_whatsapp_conversations_deleted,recovery_template_immutable');
    state.paymentCheckCount=Number(await db.sql("SELECT count(*) FROM pg_constraint WHERE conname='checkout_session_payment_method_check' AND contype='c';"));
    assert.equal(state.paymentCheckCount,1);
    const url=new URL(db.prismaUrl);
    await run('full-strategy-suite',[process.execPath,'--import','./apps/api/tests/test-network-guard.mjs','--loader','./apps/api/tests/ready-prod-loader.mjs',
      '--test','--test-concurrency=1','./'+testFile],undefined,{...environment,DATABASE_URL:db.prismaUrl,
      REVENUE_EXECUTION_TEST_DATABASE_URL:db.prismaUrl,LLM_EXECUTION_LOCAL_MARKER:db.runId,LLM_RELEASE_SQL_PORT:url.port});
    const raw=readFileSync(resolve(directory,'full-strategy-suite.stdout.log'));
    const result=parseActivationTap(raw.toString('utf8'));assert.equal(result.executed,322);assert.equal(result.passed,322);
    state.rawOutputSha256=sqlSha(raw);state.executed=result.executed;state.passed=result.passed;
    assert.equal(git(['status','--porcelain','--untracked-files=no']),'','strategy_sql_source_changed_during_tests');state.exitCode=0;
  }catch(error){state.exitCode=1;state.error=String(error.message);throw error;}
  finally{
    await db.dispose();state.cleanup={remainingContainers:0,bridge:db.bridgeStatus()};json(resolve(directory,'result.json'),state);
    console.log('NATIVE_LLM_STRATEGY_SQL_RESULT '+relative(root,directory).replaceAll('\\','/')+'/result.json');
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
