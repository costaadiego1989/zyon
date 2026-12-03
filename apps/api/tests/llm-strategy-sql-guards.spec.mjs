import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {sourceGuardStatement,sqlSha,strategySqlSchemaSha} from './llm-strategy-sql-guards.mjs';

test('native SQL guard selection preserves original UTF-8 bytes and rejects source or bounds drift',()=>{
  const source=Buffer.from('-- proteção original\nSELECT \'ação\';\n');
  const start=Buffer.byteLength('-- proteção original\n'),end=source.length-2;
  const expected=Buffer.concat([source.subarray(start,end),Buffer.from(';\n')]);
  const item={start,end,sourceSha256:sqlSha(source),sqlSha256:sqlSha(expected)};
  assert.deepEqual(sourceGuardStatement(item,source),expected);
  for(const change of [{start:2},{end:source.length+1},{start:-1},{end:start},{start:0.5},{sqlSha256:'0'.repeat(64)}])
    assert.throws(()=>sourceGuardStatement({...item,...change},source));
  assert.throws(()=>sourceGuardStatement(item,Buffer.from(source.toString().replace('ação','outra'))),/source_changed/);
});

test('native SQL fixture retains the identified production schema and authored payment constraint',()=>{
  const directory=new URL('./fixtures/llm-strategy/',import.meta.url);
  assert.equal(sqlSha(readFileSync(new URL('schema-before-review.prisma',directory))),strategySqlSchemaSha);
  const manifest=JSON.parse(readFileSync(new URL('sql-guards.json',directory),'utf8'));
  const check=manifest.objects.filter(row=>row.kind==='check');assert.equal(check.length,1);
  assert.deepEqual(check[0].identity,['check',['public','checkout_sessions'],'checkout_session_payment_method_check']);
  const source=readFileSync(new URL('../prisma/migrations/'+check[0].migration+'/migration.sql',import.meta.url));
  // Windows checkouts may translate line endings. The Linux runner deliberately
  // requires raw, target-materialized source bytes for every migration.
  const canonical=Buffer.from(source.toString('utf8').replaceAll('\r\n','\n'));
  const sql=sourceGuardStatement(check[0],canonical).toString('utf8');
  assert.ok(sql.includes('ADD CONSTRAINT checkout_session_payment_method_check'));
  assert.ok(sql.includes("CHECK (payment_method IS NULL OR payment_method IN ('pix', 'credit_card', 'boleto', 'crypto'))"));
});
