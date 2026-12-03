import assert from 'node:assert/strict';
import test from 'node:test';
import {once} from 'node:events';
import {Redis} from 'ioredis';
import {createServiceTestRedis} from './service-test-redis.mjs';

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
