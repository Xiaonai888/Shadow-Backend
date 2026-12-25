import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoDatabasePolicyReader} from './demoDatabasePolicyReader.mjs';
const accountId='11111111-1111-4111-8111-111111111111';
test('unapproved or missing database policy fails closed',async()=>{
 const read=createDemoDatabasePolicyReader({accountId,clock:()=>1000,client:{async rpc(name,args){assert.equal(name,'binance_bot_read_research_policy');assert.deepEqual(args,{p_account:accountId});return {data:null,error:null};}}});
 await assert.rejects(read({accountId,ledgerAt:999}),/POLICY_UNAVAILABLE/);
});
test('rejects stale database observation',async()=>{
 const read=createDemoDatabasePolicyReader({accountId,clock:()=>20000,client:{async rpc(){return {data:{accountId,controlsAt:1,researchOnly:true,executionAllowed:false}};}}});
 await assert.rejects(read({accountId,ledgerAt:1}),/POLICY_UNAVAILABLE/);
});
