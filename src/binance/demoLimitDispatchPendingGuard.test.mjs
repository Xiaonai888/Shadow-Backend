import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoLimitDispatchPendingGuard} from './demoLimitDispatchPendingGuard.mjs';
const accountId='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',id='shd_'+'b'.repeat(32);
const intent={accountId,id,symbol:'BTCUSDT',side:'BUY',quantity:'0.010'};
const row={id,account_id:accountId,symbol:'BTCUSDT',side:'BUY',state:'RESERVED',quantity:'0.01'};
const make=(rows=[row],enabled=()=>true)=>createDemoLimitDispatchPendingGuard({store:{pending:async()=>rows},enabled});

test('disabled guard never reads from database',async()=>{
 let n=0;const g=createDemoLimitDispatchPendingGuard({store:{pending:async()=>{n++;return [row];}}});
 assert.equal((await g.inspect(intent)).status,'DISABLED');assert.equal(n,0);
});
test('one exact unresolved RESERVED BUY matches only for review',async()=>{
 const result=await make().inspect(intent);
 assert.deepEqual(result,{status:'PENDING_MATCH_ONLY',executionAllowed:false,retryAllowed:false,releaseAllowed:false});
});
test('zero, multiple and malformed pending responses all require recovery',async()=>{
 for(const rows of [[],[row,row],null,{},[null]])assert.equal((await make(rows).inspect(intent)).status,'RECOVERY_REQUIRED');
});
test('wrong identity, state or quantity fails closed',async()=>{
 const patches=[{id:'shd_'+'a'.repeat(32)},{account_id:'cccccccc-cccc-cccc-cccc-cccccccccccc'},
  {symbol:'ETHUSDT'},{side:'SELL'},{state:'UNKNOWN'},{state:'RECONCILED'},
  {quantity:'0.02'},{quantity:0.01},{quantity:null}];
 for(const patch of patches)assert.equal((await make([{...row,...patch}]).inspect(intent)).status,'RECOVERY_REQUIRED');
});
test('invalid scope does not consult store',async()=>{
 let n=0;const g=createDemoLimitDispatchPendingGuard({enabled:()=>true,store:{pending:async()=>{n++;return [row];}}});
 for(const invalid of [{...intent,side:'SELL'},{...intent,id:'bad'},
   {...intent,accountId:'invalid'},{...intent,quantity:'not_decimal'}])
  assert.equal((await g.inspect(invalid)).status,'INVALID_SCOPE');
 assert.equal(n,0);
});
test('lost read, gate revocation and bad constructor fail closed',async()=>{
 const broken=createDemoLimitDispatchPendingGuard({enabled:()=>true,store:{pending:async()=>{throw Error('database offline');}}});
 assert.equal((await broken.inspect(intent)).status,'RECOVERY_REQUIRED');
 let on=true;const revoked=createDemoLimitDispatchPendingGuard({enabled:()=>on,store:{pending:async()=>{on=false;return [row];}}});
 assert.equal((await revoked.inspect(intent)).status,'DISABLED');
 assert.throws(()=>createDemoLimitDispatchPendingGuard(),/INVALID_PENDING_GUARD_DEPENDENCIES/);
});
