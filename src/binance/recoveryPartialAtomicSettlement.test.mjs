import test from 'node:test';
import assert from 'node:assert/strict';
import {createPartialAtomicSettlement} from './recoveryPartialAtomicSettlement.mjs';
const reservation={id:'shd_'+'a'.repeat(32),account_id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',side:'BUY',state:'UNKNOWN'};
const ledger={status:'PARTIAL_LEDGER_RECORDED_HELD',executionAllowed:false,safeToRelease:false};
for(const side of ['BUY','SELL'])test(side+' scoped once',async()=>{let n=0;const run=createPartialAtomicSettlement({enabled:()=>true,client:{schema:()=>({rpc:async(name,args)=>{n++;assert.equal(name,'binance_bot_settle_terminal_partial');assert.equal(args.p_reservation,reservation.id);return {data:true};}})}});assert.equal((await run({reservation:{...reservation,side},ledger})).status,'RELEASED');assert.equal((await run({reservation,ledger})).status,'RECONCILIATION_REQUIRED');assert.equal(n,1);});
test('default disabled',async()=>{const run=createPartialAtomicSettlement({client:{schema:()=>{throw Error('unexpected');}}});assert.equal((await run({reservation,ledger})).status,'DISABLED');});
test('invalid ledger blocks RPC',async()=>{const run=createPartialAtomicSettlement({enabled:()=>true,client:{schema:()=>{throw Error('unexpected');}}});assert.equal((await run({reservation,ledger:{...ledger,safeToRelease:true}})).status,'RECONCILIATION_REQUIRED');});
test('RPC failure holds',async()=>{const run=createPartialAtomicSettlement({enabled:()=>true,client:{schema:()=>({rpc:async()=>({error:true})})}});assert.equal((await run({reservation,ledger})).status,'RECONCILIATION_REQUIRED');});
