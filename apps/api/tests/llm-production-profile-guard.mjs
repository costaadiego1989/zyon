import net from 'node:net';
import {syncBuiltinESMExports} from 'node:module';
if(process.env.RUN_LLM_PRODUCTION_PROFILE!=='1')throw Error('production_profile_explicit_live_required');
const originalFetch=globalThis.fetch;
globalThis.fetch=async(input,init)=>{
 const url=new URL(input instanceof Request?input.url:String(input));
 if(url.href!=='https://api.deepseek.com/v1/chat/completions'||init?.method!=='POST')throw Error('production_profile_network_forbidden');
 return originalFetch(input,{...init,redirect:'error'});
};
const connect=net.Socket.prototype.connect;
net.Socket.prototype.connect=function(...args){
 const normalized=Array.isArray(args[0])?args[0]:args,first=normalized[0];
 if(!first||typeof first!=='object'||first.path||first.host!=='api.deepseek.com'||Number(first.port)!==443)throw Error('production_profile_socket_forbidden');
 return connect.apply(this,args);
};
syncBuiltinESMExports();
