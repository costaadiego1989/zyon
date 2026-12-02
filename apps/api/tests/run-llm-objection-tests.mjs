import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {providerTestEnvironment} from './run-llm-provider-tests.mjs';
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  if(process.argv.length!==3||process.argv[2]!=='--live')throw Error('objection_diagnostic_explicit_live_argument_required');
  const root=fileURLToPath(new URL('../../../',import.meta.url)),dotenv=createRequire(import.meta.url)('dotenv');
  const config=dotenv.parse(fs.readFileSync('C:/Users/Admin/Desktop/AACP/apps/api/.env')),env=providerTestEnvironment(process.env,config);
  const child=spawnSync(process.execPath,['--import',new URL('./llm-provider-live-guard.mjs',import.meta.url).href,'--loader',new URL('./ready-prod-loader.mjs',import.meta.url).href,
   path.join(root,'apps/api/tests/llm-objection-diagnostic.ts'),'--live'],{cwd:root,env,stdio:'inherit',timeout:660000});
  if(child.error)throw Error('objection_diagnostic_child_failed');process.exitCode=child.status??1;
 }catch{process.stderr.write('objection_diagnostic_launch_failed\n');process.exitCode=1;}
}
