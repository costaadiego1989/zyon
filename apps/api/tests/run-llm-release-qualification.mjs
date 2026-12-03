import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {providerTestEnvironment} from './run-llm-provider-tests.mjs';

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  if(process.argv[2]!=='--live'||!['1','2','conditions-followup'].includes(process.argv[3])||process.argv.length!==4)throw Error('qualification_explicit_batch_required');
  const root=fileURLToPath(new URL('../../../',import.meta.url));
  const config=createRequire(import.meta.url)('dotenv').parse(fs.readFileSync('C:/Users/Admin/Desktop/AACP/apps/api/.env'));
  const env={...providerTestEnvironment(process.env,config),CHECKOUT_LLM_PROVIDER:'deepseek',
   ...(process.argv[3]==='conditions-followup'?{RUN_LLM_CONDITIONS_FOLLOWUP:'1'}:{})};
  const child=spawnSync(process.execPath,['--import',new URL('./llm-provider-live-guard.mjs',import.meta.url).href,
   '--loader',new URL('./ready-prod-loader.mjs',import.meta.url).href,path.join(root,'apps/api/tests/llm-release-qualification.ts'),'--live',process.argv[3]],
   {cwd:root,env,stdio:'inherit',timeout:660000});
  if(child.error)throw Error('qualification_child_failed');process.exitCode=child.status??1;
 }catch{process.stderr.write('qualification_launch_failed\n');process.exitCode=1;}
}
