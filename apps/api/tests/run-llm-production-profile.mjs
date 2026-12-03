import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
import {providerTestEnvironment} from './run-llm-provider-tests.mjs';
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  if(process.argv.length!==3||process.argv[2]!=='--live')throw Error('production_profile_explicit_live_required');
  const root=fileURLToPath(new URL('../../../',import.meta.url));
  const config=createRequire(import.meta.url)('dotenv').parse(fs.readFileSync('C:/Users/Admin/Desktop/AACP/apps/api/.env'));
  const selected=providerTestEnvironment(process.env,config);
  const env={...selected,RUN_LLM_PRODUCTION_PROFILE:'1',CHECKOUT_LLM_PROVIDER:'openrouter',CHECKOUT_LLM_MODEL:'deepseek-flash',
   OPENROUTER_API_KEY:selected.DEEPSEEK_API_KEY,OPENROUTER_BASE_URL:'https://api.deepseek.com/v1',OPENROUTER_MODEL:'deepseek-chat',
   LOCAL_LLM_BASE_URL:'https://api.deepseek.com/v1',LOCAL_LLM_MODEL:'deepseek-chat'};
  const child=spawnSync(process.execPath,['--import',new URL('./llm-production-profile-guard.mjs',import.meta.url).href,
   '--loader',new URL('./ready-prod-loader.mjs',import.meta.url).href,path.join(root,'apps/api/tests/llm-production-profile.ts'),'--live'],
   {cwd:root,env,stdio:'inherit',timeout:660000});
  if(child.error)throw Error('production_profile_child_failed');process.exitCode=child.status??1;
 }catch{process.stderr.write('production_profile_launch_failed\n');process.exitCode=1;}
}
