import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoResearchPolicyDraftWriter} from './demoResearchPolicyDraftWriter.mjs';
test('database failure is not reported as saved',async()=>{const save=createDemoResearchPolicyDraftWriter({client:{from(){return {async upsert(){return {error:{message:'private'}};}};}},normalize:()=>({accountId:'a',researchOnly:true,executionAllowed:false})});await assert.rejects(save('a',{}),/^Error: POLICY_WRITE_FAILED$/);});
