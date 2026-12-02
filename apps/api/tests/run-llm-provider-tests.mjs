import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';

// The user requested provider tests before publication. Credentials remain in
// an ephemeral child environment; no env/config file is written or reported.
export function providerTestEnvironment(source,config){
 if(!config.DEEPSEEK_API_KEY||!['deepseek-chat','deepseek-flash','deepseek-v4-pro'].includes(config.DEEPSEEK_MODEL??'deepseek-chat'))throw Error('provider_test_configuration_missing');
 const keep=['PATH','Path','SystemRoot','SYSTEMROOT','WINDIR','windir','COMSPEC','ComSpec','PATHEXT','TEMP','TMP','LOCALAPPDATA','APPDATA','USERPROFILE','HOME'];
 return{...Object.fromEntries(keep.filter(key=>source[key]!==undefined).map(key=>[key,source[key]])),NODE_ENV:'test',
  RUN_AI_GOVERNANCE_LIVE:'1',RUN_LLM_PROVIDER_TESTS:'1',DEEPSEEK_API_KEY:config.DEEPSEEK_API_KEY,
  DEEPSEEK_MODEL:config.DEEPSEEK_MODEL??'deepseek-chat',DEEPSEEK_BASE_URL:'https://api.deepseek.com'};
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  if(process.argv.length!==3||process.argv[2]!=='--live')throw Error('provider_test_explicit_live_argument_required');
  const root=fileURLToPath(new URL('../../../',import.meta.url)),dotenv=createRequire(import.meta.url)('dotenv');
  const config=dotenv.parse(fs.readFileSync('C:/Users/Admin/Desktop/AACP/apps/api/.env'));
  const env=providerTestEnvironment(process.env,config);
  const child=spawnSync(process.execPath,['--import',new URL('./llm-provider-live-guard.mjs',import.meta.url).href,
   '--loader',new URL('./ready-prod-loader.mjs',import.meta.url).href,path.join(root,'apps/api/tests/llm-predeployment-evaluation.ts'),'--live'],
   {cwd:root,env,stdio:'inherit',timeout:660000});
  if(child.error)throw Error('provider_test_child_failed');process.exitCode=child.status??1;
 }catch{process.stderr.write('provider_test_launch_failed\n');process.exitCode=1;}
}
