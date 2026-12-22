import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';

export const strategySqlBaseline='92fa133c68c07c5c9e7194bd99e0264fdc0fd6bc';
export const strategySqlSchemaSha='9b9da222695cab7681d1a794c6f85a602be4ce2508e469f77c625eb3ddafd0f5';
export const strategySqlMigrations=['20261201130000_strategy_semantic_review_budget','20261215150000_sales_rotation','20261215180000_knowledge_test_quota','20261217190000_story_drafts',
    '20261221000100_checkout_conversion',
    '20261221100000_sales_journeys',
    '20261221110000_sales_journey_retention',
    '20261221120000_journey_referrals',
    '20261221130000_journey_ad_evidence',
    '20261221140000_recovery_template_steps',
    '20261221235000_recovery_schedule'];
// Migrations following the snapshot run in full after restoring the historical guards.

export const sqlSha=bytes=>createHash('sha256').update(bytes).digest('hex');

/** Bounds refer to original UTF-8 bytes, as emitted by PostgreSQL's parser.
 * No SQL is reconstructed from names, interpreted as natural language or
 * accepted from a caller's executable statement. */
export function sourceGuardStatement(item,source){
  assert.ok(Buffer.isBuffer(source),'strategy_guard_original_bytes_required');
  assert.equal(sqlSha(source),item.sourceSha256,'strategy_guard_source_changed');
  assert.ok(Number.isSafeInteger(item.start)&&Number.isSafeInteger(item.end)
    &&item.start>=0&&item.end>item.start&&item.end<=source.length,'strategy_guard_byte_bounds');
  const statement=Buffer.concat([source.subarray(item.start,item.end),Buffer.from(';\n')]);
  assert.equal(sqlSha(statement),item.sqlSha256,'strategy_guard_statement_changed');
  return statement;
}

export function projectStrategyGuards(manifest,readMigration,migrationIds){
  assert.equal(manifest.version,1);assert.equal(manifest.parser,'pglast==8.9');
  assert.equal(manifest.kind,'identified_schema_plus_actual_sql_guards_not_historical_replay');
  assert.equal(manifest.baselineRevision,strategySqlBaseline);
  assert.equal(manifest.baselineSchemaSha256,strategySqlSchemaSha);
  assert.equal(manifest.sources.length,162);assert.equal(manifest.objects.length,116);
  const ids=manifest.sources.map(row=>row.migration);
  assert.equal(new Set(ids).size,ids.length);
  assert.deepEqual(ids,[...migrationIds].filter(id=>!strategySqlMigrations.includes(id)).sort(),'strategy_guard_inventory_changed');
  assert.deepEqual([...ids,...strategySqlMigrations].sort(),[...migrationIds].sort(),'strategy_guard_inventory_changed');
  const sources=new Map();
  for(const row of manifest.sources){
    assert.match(row.migration,/^[0-9]{8}[A-Za-z0-9_]*$/,'strategy_guard_path');
    const bytes=readMigration(row.migration);
    assert.equal(sqlSha(bytes),row.sha256,'strategy_guard_inventory_source_changed:'+row.migration);
    sources.set(row.migration,bytes);
  }
  assert.deepEqual(Object.fromEntries(['view','function','check','trigger'].map(kind=>
    [kind,manifest.objects.filter(row=>row.kind===kind).length])),{view:1,function:52,check:1,trigger:62});
  const ordered=['view','function','check','trigger'].flatMap(kind=>manifest.objects.filter(row=>row.kind===kind));
  return ordered.map(item=>({item,statement:sourceGuardStatement(item,sources.get(item.migration))}));
}
