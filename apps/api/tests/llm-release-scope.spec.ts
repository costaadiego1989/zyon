import assert from 'node:assert/strict';
import test from 'node:test';
import {digest} from './llm-release-qualification.js';
import {qualificationNewSource,verifyQualificationInventory,verifyQualificationScope,verifyStateOutsideHandoff} from './llm-release-scope.js';

test('PQL-06 all prior artifacts and every unowned source file retain their exact bytes and file sets',()=>{
 assert.deepEqual(verifyQualificationScope(),{sourceFiles:6258,unchangedSource:6238,ownedSource:20,predecessors:1028,checked:7266,decisionsPreserved:true});
});

test('PQL-06 a missing or changed predecessor and unowned source cannot hide behind an unchanged count',()=>{
 const source='apps/api/src/protected.ts',artifact='.specs/features/prior/proof.json';
 const bytes:Record<string,string>={[source]:'source-v1',[artifact]:'proof-v1',...Object.fromEntries(qualificationNewSource.map(file=>[file,'owned']))};
 const expected={sourceHead:'snapshot',source:{[source]:digest(bytes[source])},artifacts:{[artifact]:digest(bytes[artifact])}};
 const actual={source:[source,...qualificationNewSource],artifacts:[artifact],hash:(file:string)=>digest(bytes[file])};
 assert.deepEqual(verifyQualificationInventory(expected,actual),{sourceFiles:3,unchangedSource:1,ownedSource:2,predecessors:1,checked:2});
 bytes[source]='changed';assert.throws(()=>verifyQualificationInventory(expected,actual),{message:'qualification_protected_source_bytes'});bytes[source]='source-v1';
 bytes[artifact]='changed';assert.throws(()=>verifyQualificationInventory(expected,actual),{message:'qualification_predecessor_bytes'});bytes[artifact]='proof-v1';
 assert.throws(()=>verifyQualificationInventory(expected,{...actual,artifacts:['.specs/features/replaced/proof.json']}),{message:'qualification_protected_file_set'});
 assert.throws(()=>verifyQualificationInventory(expected,{...actual,source:['apps/api/src/replaced.ts',...qualificationNewSource]}),{message:'qualification_protected_file_set'});
});

test('PQL-06 updating the handoff preserves all decisions and previous release history',()=>{
 const before='# State\n## Handoff\nold\n## Decisions\nkeep this decision\n## Prior release\nkeep history\n';
 assert.equal(verifyStateOutsideHandoff(before,before.replace('old','new handoff')),true);
 assert.throws(()=>verifyStateOutsideHandoff(before,before.replace('keep this decision','changed')),{message:'qualification_state_decisions_changed'});
 assert.throws(()=>verifyStateOutsideHandoff(before,before.replace('keep history','changed')),{message:'qualification_state_decisions_changed'});
});
