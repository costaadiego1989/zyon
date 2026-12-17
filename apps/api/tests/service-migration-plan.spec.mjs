import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync} from 'node:fs';
import test from 'node:test';
import {assertServiceMigrationInventory} from './service-migration-bootstrap.mjs';
const provenance=JSON.parse(readFileSync(new URL('./fixtures/service-business/baseline-provenance.json',import.meta.url),'utf8'));
const managed=readdirSync(new URL('../prisma/deploy-migrations/',import.meta.url),{withFileTypes:true}).filter(row=>row.isDirectory()).map(row=>row.name).sort();
const review='20261201130000_strategy_semantic_review_budget';

test('PQL-05 the real new review migration stays pending and all47 identified baseline records retain their exact identity',()=>{
 const plan=assertServiceMigrationInventory(provenance,managed);
 assert.equal(plan.baseline.length,47);assert.equal(plan.execute.length,9);assert.equal(managed.length,56);
 assert.equal(createHash('sha256').update(JSON.stringify(plan.baseline)).digest('hex'),'32f14df9895e3271f3a4c443e4820366ffcd62cc77d69521c2f1f8f7101815b6');
 const sales='20261215150000_sales_rotation';
 const quota='20261215180000_knowledge_test_quota';
 const stories='20261217190000_story_drafts';
 assert.deepEqual(plan.execute.slice(-3),[sales,quota,stories]);
 assert.throws(()=>assertServiceMigrationInventory(provenance,managed.filter(id=>id!==stories)));
 assert.deepEqual(readFileSync(new URL('../prisma/migrations/'+stories+'/migration.sql',import.meta.url)),
   readFileSync(new URL('../prisma/deploy-migrations/'+stories+'/migration.sql',import.meta.url)));
 assert.throws(()=>assertServiceMigrationInventory(provenance,managed.filter(id=>id!==quota)));
 assert.deepEqual(readFileSync(new URL('../prisma/migrations/'+quota+'/migration.sql',import.meta.url)),
   readFileSync(new URL('../prisma/deploy-migrations/'+quota+'/migration.sql',import.meta.url)));
 assert.throws(()=>assertServiceMigrationInventory(provenance,managed.filter(id=>id!==sales)));
 assert.deepEqual(readFileSync(new URL('../prisma/migrations/'+sales+'/migration.sql',import.meta.url)),
   readFileSync(new URL('../prisma/deploy-migrations/'+sales+'/migration.sql',import.meta.url)));
 assert.ok(plan.execute.includes(review));assert.ok(!plan.baseline.some(row=>row.id===review));
});

test('PQL-05 unknown SQL, hiding the new migration or marking it resolved blocks the release fixture',()=>{
 assert.throws(()=>assertServiceMigrationInventory(provenance,[...managed,'20990101000000_unreviewed']));
 assert.throws(()=>assertServiceMigrationInventory(provenance,managed.filter(id=>id!==review)));
 const omitted=structuredClone(provenance);omitted.executeMigrations=omitted.executeMigrations.filter(id=>id!==review);
 assert.throws(()=>assertServiceMigrationInventory(omitted,managed));
 const resolved=structuredClone(provenance);resolved.baselineMigrations[0]={id:review,canonicalSha256:'0'.repeat(64),source:'forged'};
 assert.throws(()=>assertServiceMigrationInventory(resolved,managed));
});
