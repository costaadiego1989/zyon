import assert from 'node:assert/strict';
import {createServer} from 'node:net';
import {spawn} from 'node:child_process';
import {assertLocalDockerEndpoint} from './local-disposable-postgres.mjs';

// Fixed container loopback and port. Bash is present in the pinned Neo4j image;
// binary Bolt bytes travel through cat without interpretation or logging.
const command='set -eu\nexec 3<>/dev/tcp/127.0.0.1/7687\ncat <&3 &\nreader=$!\ntrap \'kill "$reader" 2>/dev/null || true\' EXIT\ncat >&3\n';

export async function openOwnedGraphExecBridge({id,runId,context,endpoint,env,inspect}){
  assert.match(id,/^[a-f0-9]{64}$/);assert.match(runId,/^[a-f0-9-]{36}$/);assert.match(context,/^[A-Za-z0-9_.-]+$/);
  assertLocalDockerEndpoint(endpoint);
  const info=await inspect();assert.equal(info.Id,id);assert.equal(info.Name,'/zyon-service-graph-'+runId);
  assert.equal(info.Config.Labels['com.zyon.service-test'],runId);assert.equal(info.HostConfig.NetworkMode,'none');
  assert.equal(info.Config.Hostname,'localhost');
  assert.equal(Object.keys(info.HostConfig.PortBindings??{}).length,0);
  const sockets=new Set(),children=new Map();let closing=false;
  const server=createServer(socket=>{
    if(closing){socket.destroy();return;}sockets.add(socket);let child;
    const stop=()=>{socket.destroy();child?.stdin.destroy();child?.stdout.destroy();
      if(child&&child.exitCode===null&&child.signalCode===null)child.kill();};
    socket.on('error',stop);socket.on('close',()=>{sockets.delete(socket);stop();});
    try{
      child=spawn('docker',['--context',context,'exec','--interactive',id,'bash','-c',command],{env,windowsHide:true,stdio:['pipe','pipe','pipe']});
      const done=new Promise(resolve=>child.once('close',()=>{children.delete(child);stop();resolve();}));children.set(child,done);
      child.on('error',stop);child.stdin.on('error',stop);child.stdout.on('error',stop);child.stderr.on('error',stop);child.stderr.resume();
      socket.pipe(child.stdin);child.stdout.pipe(socket);
    }catch{stop();}
  });
  const status=()=>({listening:server.listening,sockets:sockets.size,children:children.size});
  const close=async()=>{
    closing=true;let timer;
    const stopped=server.listening?new Promise((yes,no)=>server.close(error=>error?no(error):yes())):Promise.resolve();
    const closedSockets=[...sockets].map(socket=>socket.closed?Promise.resolve():new Promise(resolve=>socket.once('close',resolve)));
    const closedChildren=[...children.values()];
    for(const socket of sockets)socket.destroy();
    for(const child of children.keys()){child.stdin.destroy();child.stdout.destroy();if(child.exitCode===null&&child.signalCode===null)child.kill();}
    try{await Promise.race([Promise.all([stopped,...closedSockets,...closedChildren]),
      new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('owned_graph_bridge_cleanup_timeout')),5000);})]);}
    finally{clearTimeout(timer);}
    assert.deepEqual(status(),{listening:false,sockets:0,children:0});
  };
  try{
    await new Promise((yes,no)=>{server.once('error',no);server.listen({host:'127.0.0.1',port:0,exclusive:true},yes);});
    const address=server.address();assert.ok(address&&typeof address!=='string'&&address.address==='127.0.0.1'&&address.port>1024);
    return{uri:'bolt://127.0.0.1:'+address.port,close,status};
  }catch(error){await close();throw error;}
}
