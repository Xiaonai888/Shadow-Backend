import test from 'node:test';
import assert from 'node:assert/strict';
import {createCentralRecovery,recoveryScope} from './centralRecovery.mjs';
const accountId='77777777-7777-4777-8777-777777777777',reservationId='shd_'+'8'.repeat(32);
const scope={accountId,reservationId,symbol:'SOLUSDT',side:'SELL'};
const row={account_id:accountId,id:reservationId,symbol:'SOLUSDT',side:'SELL',state:'RESERVED'};
test('strict scope survives repeated normalization and has separate cache key',()=>{const a=recoveryScope(scope);assert.deepEqual(recoveryScope(a.scope),a);assert.notEqual(a.key,recoveryScope({accountId,reservationId}).key);});
test('incomplete or wrong bound scope rejected',()=>{for(const x of [{...scope,side:'BUY'},{...scope,symbol:undefined},{...scope,side:undefined}])assert.equal(recoveryScope(x),null);});
function fixture(r){let calls=0;const core=createCentralRecovery({store:{pending:async()=>[r]},accounting:{run:async()=>{calls++;return {status:'ACCOUNTED'};}},ingest:{run:async()=>({status:'RECORDED'})},verify:async()=>({status:'VERIFIED'}),release:async()=>({status:'RELEASED'})});return {core,calls:()=>calls};}
test('central readback mismatch blocks accounting',async()=>{for(const r of [{...row,side:'BUY'},{...row,symbol:'BTCUSDT'},{...row,state:'RECONCILED'}]){const f=fixture(r);assert.equal((await f.core.run(scope)).status,'RECONCILIATION_REQUIRED');assert.equal(f.calls(),0);}});
test('matching bound scope uses existing recovery',async()=>{const f=fixture(row);assert.equal((await f.core.run(scope)).status,'RELEASED');assert.equal(f.calls(),1);});
test('legacy cached success cannot satisfy bound SELL',async()=>{const f=fixture({...row,side:'BUY'});assert.equal((await f.core.run({accountId,reservationId})).status,'RELEASED');assert.equal((await f.core.run(scope)).status,'RECONCILIATION_REQUIRED');assert.equal(f.calls(),1);});
