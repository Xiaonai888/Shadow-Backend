import test from 'node:test';
import assert from 'node:assert/strict';
import {createLimitStagingFlow} from './demoRiskLimitStagingFlow.mjs';
import {createLimitStagingWriter} from './demoRiskLimitStagingWriter.mjs';

const draft=Object.freeze({status:'DRAFT_ONLY',executionAllowed:false,type:'LIMIT',
 side:'BUY',timeInForce:'GTC',accountId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
 id:'shd_'+'b'.repeat(32),symbol:'BTCUSDT',quantity:'1',price:'100',
 reservedQuote:'100',stopPrice:'90',targetPrice:'110'});
const preflight=async()=>({status:'BUDGET_MATCH_ONLY',executionAllowed:false,reservationCreated:false});
const readback=async()=>({status:'MATCH_ONLY',executionAllowed:false});

test('integrated staging writes once, then holds both flow and writer',async()=>{
 let calls=0;
 const writer=createLimitStagingWriter({isolatedStaging:()=>true,
  client:{schema:()=>({rpc:async()=>{calls++;return {data:true};}})}});
 const flow=createLimitStagingFlow({writer,readback,preflight,enabled:()=>true});
 const result=await flow(draft);
 assert.deepEqual(result,{status:'STAGING_RESERVED_NOT_SUBMITTED',executionAllowed:false});
 assert.deepEqual(await flow(draft),{status:'RECONCILIATION_REQUIRED',executionAllowed:false});
 assert.deepEqual(await writer(draft),{status:'RECONCILIATION_REQUIRED',executionAllowed:false});
 assert.equal(calls,1);
});

test('ambiguous committed write never triggers a repeat at either layer',async()=>{
 let calls=0;
 const writer=createLimitStagingWriter({isolatedStaging:()=>true,
  client:{schema:()=>({rpc:async()=>{calls++;throw Error('reply lost');}})}});
 const flow=createLimitStagingFlow({writer,readback,preflight,enabled:()=>true});
 assert.equal((await flow(draft)).status,'RECONCILIATION_REQUIRED');
 assert.equal((await flow(draft)).status,'RECONCILIATION_REQUIRED');
 assert.equal((await writer(draft)).status,'RECONCILIATION_REQUIRED');
 assert.equal(calls,1);
});
