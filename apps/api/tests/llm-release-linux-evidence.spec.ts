import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import test from 'node:test';
import {linuxEvidenceDirectory,verifyLinuxMetadata,verifyLinuxReleaseEvidence} from './llm-release-linux-evidence.js';

test('PQL-05 actual Linux builds, owned migrations, seven runtime families and four opaque images bind the current candidate',()=>{
 const result=verifyLinuxReleaseEvidence();
 assert.equal(result.criticalFamilies,7);assert.equal(result.images,4);assert.equal(result.localLinux,true);assert.equal(result.deploymentPerformed,false);
});

test('PQL-05 a failed image, missing frontend, changed payload or mismatched Node cannot be declared qualified',()=>{
 const json=(file:string)=>JSON.parse(readFileSync(resolve(linuxEvidenceDirectory,file),'utf8').replace(/^\uFEFF/,''));
 const manifest=json('manifest.json'),runtime=json('runtime.json'),transport=json('transport.json'),validation=json('image-validation.json');
 const rejects=(action:()=>unknown,message:string)=>assert.throws(action,error=>error instanceof assert.AssertionError&&error.message.startsWith(message));
 assert.equal(verifyLinuxMetadata(manifest,runtime,transport,validation),true);
 const failed=structuredClone(validation);failed.images[0].verifyExitCode=1;
 rejects(()=>verifyLinuxMetadata(manifest,runtime,transport,failed),'qualification_linux_image_verify_failed');
 const missing=structuredClone(validation);missing.images.pop();
 rejects(()=>verifyLinuxMetadata(manifest,runtime,transport,missing),'qualification_linux_all_images');
 const changed=structuredClone(transport);changed.apiPayloadSha256='0'.repeat(64);
 rejects(()=>verifyLinuxMetadata(manifest,runtime,changed,validation),'qualification_linux_payload');
 const other=structuredClone(transport);other.nodeRuntime.nodeVersion='v24.0.0';
 rejects(()=>verifyLinuxMetadata(manifest,runtime,other,validation),'qualification_linux_runtime');
});
