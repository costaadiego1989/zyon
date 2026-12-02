import net from 'node:net';
import {syncBuiltinESMExports} from 'node:module';

// Test-only accident protection, not an OS sandbox. The normal offline guard
// stays unchanged; this entry is selected only by the explicit live launcher.
if(process.env.RUN_LLM_PROVIDER_TESTS!=='1')throw Error('provider_test_live_opt_in_required');
const original=globalThis.fetch;
globalThis.fetch=async(input,init)=>{
 const url=new URL(input instanceof Request?input.url:String(input));
 if(url.origin!=='https://api.deepseek.com'||url.pathname!=='/chat/completions'||url.username||url.password||url.search||url.hash
  ||init?.method!=='POST')throw Error('provider_test_network_forbidden');
 return original(input,{...init,redirect:'error'});
};
const connect=net.Socket.prototype.connect;
net.Socket.prototype.connect=function(...args){
 const normalized=Array.isArray(args[0])?args[0]:args,first=normalized[0];
 if(!first||typeof first!=='object'||first.path||first.host!=='api.deepseek.com'||Number(first.port)!==443)throw Error('provider_test_socket_forbidden');
 return connect.apply(this,args);
};
syncBuiltinESMExports();
