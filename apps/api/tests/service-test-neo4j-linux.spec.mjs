import assert from 'node:assert/strict';
import test from 'node:test';
import neo4j from 'neo4j-driver';
import {assertOwnedServiceNeo4j,createServiceTestNeo4j} from './service-test-neo4j.mjs';

test('graph exec transport rejects published ports, foreign identities and host mounts',()=>{
  const id='a'.repeat(64),runId='11111111-1111-4111-8111-111111111111';
  const info={Id:id,Name:'/zyon-service-graph-'+runId,Config:{Hostname:'localhost',Labels:{'com.zyon.service-test':runId}},
    HostConfig:{NetworkMode:'none',PortBindings:{}},Mounts:[{Type:'volume'}]};
  assertOwnedServiceNeo4j(info,id,runId,'loopback-exec');
  for(const change of [{Id:'b'.repeat(64)},{Name:'/foreign'},{Config:{Labels:{}}},{Mounts:[{Type:'bind'}]},
    {HostConfig:{NetworkMode:'bridge',PortBindings:{}}},{HostConfig:{NetworkMode:'none',PortBindings:{'7687/tcp':[{}]}}}])
    assert.throws(()=>assertOwnedServiceNeo4j({...info,...change},id,runId,'loopback-exec'));
});

test('Linux graph fixture uses authenticated real Bolt and owned native persistence without a host port',async()=>{
  assert.equal(process.platform,'linux');const owned=await createServiceTestNeo4j();let foreign;
  try{
    assert.equal(owned.network,'none');assert.equal(typeof owned.bridgeStatus,'function');
    assert.deepEqual(await owned.query('MATCH (m:ServiceTestMarker) RETURN m.runId AS runId'),[{runId:owned.runId}]);
    await owned.query('CREATE (:OwnedTransportWitness {runId:$runId,value:$value})',{runId:owned.runId,value:'native-bolt-write'});
    assert.deepEqual(await owned.query('MATCH (m:OwnedTransportWitness {runId:$runId}) RETURN m.value AS value',{runId:owned.runId}),[{value:'native-bolt-write'}]);
    foreign=neo4j.driver(owned.uri,neo4j.auth.basic('neo4j','synthetic-wrong-password'),{connectionTimeout:1000,maxTransactionRetryTime:0,maxConnectionPoolSize:1});
    await assert.rejects(foreign.verifyConnectivity(),error=>error.code==='Neo.ClientError.Security.Unauthorized');
  }finally{await foreign?.close();await owned.dispose();}
  assert.deepEqual(owned.bridgeStatus(),{listening:false,sockets:0,children:0});
});
