import test from 'node:test';
import assert from 'node:assert/strict';
import {createPartialAtomicSettlement} from './recoveryPartialAtomicSettlement.mjs';
const reservation={id:'shd_'+'a'.repeat(32),account_id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',symbol:'BTCUSDT',side:'SELL',state:'UNKNOWN'};
const ledger={status:'PARTIAL_LEDGER_RECORDED_HELD',executionAllowed:false,safeToRelease:false};
for(const [name,enabled,sellEnabled,side,response,expected,calls] of [
 ['default off',false,false,'SELL',{data:true},'DISABLED',0],
 ['SELL off',true,false,'SELL',{data:true},'PARTIAL_SELL_REVIEW_REQUIRED',0],
 ['SELL on',true,true,'SELL',{data:true},'PARTIAL_SETTLED',1],
 ['BUY unchanged',true,false,'BUY',{data:true},'PARTIAL_SETTLED',1],
 ['SQL denied',true,true,'SELL',{error:true},'RECONCILIATION_REQUIRED',1],
 ['SQL false',true,true,'SELL',{data:false},'RECONCILIATION_REQUIRED',1]])test(name,async()=>{let n=0;const run=createPartialAtomicSettlement({enabled:()=>enabled,sellEnabled:()=>sellEnabled,client:{schema:()=>({rpc:async(name,args)=>{n++;assert.equal(name,'binance_bot_settle_terminal_partial');assert.deepEqual(args,{p_account:reservation.account_id,p_reservation:reservation.id});return response;}})}});assert.equal((await run({reservation:{...reservation,side},ledger})).status,expected);await run({reservation:{...reservation,side},ledger});assert.equal(n,calls);});
test('invalid evidence blocks',async()=>{const run=createPartialAtomicSettlement({enabled:()=>true,sellEnabled:()=>true,client:{schema:()=>{throw Error('unexpected');}}});assert.equal((await run({reservation,ledger:{...ledger,safeToRelease:true}})).status,'RECONCILIATION_REQUIRED');});
