import assert from 'node:assert/strict';
import test from 'node:test';
import {once} from 'node:events';
import {Redis} from 'ioredis';
import {createServiceTestRedis} from './service-test-redis.mjs';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {dockerEnvironment} from './local-disposable-postgres.mjs';
import {assertOwnedRedisContainer} from './local-disposable-redis.mjs';

test('Linux service fixture keeps real Redis commands and subscriptions on an owned network-none exec bridge',async()=>{
  assert.equal(process.platform,'linux');
  const owned=await createServiceTestRedis(),clients=[];
  try{
    assert.equal(owned.network,'none');assert.equal(typeof owned.bridgeStatus,'function');
    for(let index=0;index<3;index++){
      const client=new Redis(owned.url,{lazyConnect:true,maxRetriesPerRequest:0,retryStrategy:()=>null});
      clients.push(client);await client.connect();assert.equal(await client.ping(),'PONG');
      assert.equal(await client.get('aacp:synthetic:run'),owned.runId);
    }
    const [writer,reader,subscriber]=clients,channel='owned-'+owned.runId;
    assert.equal(await writer.set(channel,'real-owned-value'),'OK');assert.equal(await reader.get(channel),'real-owned-value');
    assert.equal(await subscriber.subscribe(channel),1);
    const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),5000);
    try{
      const message=once(subscriber,'message',{signal:controller.signal});
      assert.equal(await writer.publish(channel,'native-subscription'),1);
      assert.deepEqual(await message,[channel,'native-subscription']);
    }finally{clearTimeout(timer);}
    assert.equal(await subscriber.unsubscribe(channel),0);
  }finally{
    for(const client of clients)client.disconnect();
    await owned.dispose();
  }
  assert.deepEqual(owned.bridgeStatus(),{listening:false,sockets:0,children:0});
});

test('Linux service Redis admits forty simultaneous native connections without OCI process throttling',async()=>{
  assert.equal(process.platform,'linux');
  const owned=await createServiceTestRedis(),clients=[];
  const execute=promisify(execFile),env=dockerEnvironment(process.env);
  const docker=async args=>(await execute('docker',args,{env,windowsHide:true,timeout:10000,maxBuffer:1_000_000})).stdout.trim();
  try{
    const info=JSON.parse(await docker(['inspect','aacp-auth-redis-'+owned.runId]))[0];
    assertOwnedRedisContainer(info,info.Id,owned.runId,256);
    const results=await Promise.allSettled(Array.from({length:40},async()=>{
      const client=new Redis(owned.url,{lazyConnect:true,maxRetriesPerRequest:0,retryStrategy:()=>null,
        connectTimeout:1500,commandTimeout:2000,enableOfflineQueue:false});
      client.on('error',()=>{});clients.push(client);await client.connect();
      assert.equal(await client.ping(),'PONG');assert.equal(await client.get('aacp:synthetic:run'),owned.runId);
    }));
    assert.equal(results.length,40);assert.equal(results.filter(row=>row.status==='fulfilled').length,40);
    assert.deepEqual(results.filter(row=>row.status==='rejected'),[]);
    // Real cgroup counters prove no fork was refused during the connection burst.
    const counters=await docker(['exec',info.Id,'cat','/sys/fs/cgroup/pids.events','/sys/fs/cgroup/pids.max']);
    assert.equal(counters,'max 0\n256');
    console.log('OWNED_REDIS_NATIVE_BURST '+JSON.stringify({connections:40,pidsLimit:256,processLimitEvents:0,retries:0}));
  }finally{
    for(const client of clients)client.disconnect();await owned.dispose();
  }
  assert.deepEqual(owned.bridgeStatus(),{listening:false,sockets:0,children:0});
});
