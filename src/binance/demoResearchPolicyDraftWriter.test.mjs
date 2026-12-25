import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoResearchPolicyDraftWriter} from './demoResearchPolicyDraftWriter.mjs';
test('saving always revokes approval',async()=>{let row;const save=createDemoResearchPolicyDraftWriter({client:{from(name){assert.equal(name,'binance_bot_research_policy');return {async upsert(r){row=r;return {error:null};}};}},normalize:()=>({accountId:'a',researchOnly:true,executionAllowed:false}),clock:()=>1000});assert.equal((await save('a',{})).approved,false);assert.equal(row.approved,false);assert.equal(row.account_id,'a');});
test('invalid scope never writes',async()=>{const save=createDemoResearchPolicyDraftWriter({client:{from(){assert.fail();}},normalize:()=>({accountId:'b',researchOnly:true,executionAllowed:false})});await assert.rejects(save('a',{}),/INVALID_POLICY/);});
