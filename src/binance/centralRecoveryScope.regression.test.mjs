import test from 'node:test';
import assert from 'node:assert/strict';
import {createCentralRecovery} from './centralRecovery.mjs';
const accountId='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',reservationId='shd_'+'a'.repeat(32);
const scope={accountId,reservationId};
const row={id:reservationId,account_id:accountId,symbol:'BTCUSDT',side:'BUY'};
function fixture(){let rows=[row],reads=0,writes=0,now=0;const c=createCentralRecovery({store:{pending:async()=>{reads++;return rows;}},accounting:{run:async()=>({status:'ACCOUNTED'})},ingest:{run:async()=>({status:'RECORDED'})},verify:async()=>({status:'VERIFIED'}),release:async()=>{writes++;return {status:'RELEASED'};},clock:()=>now});return {c,setRows:r=>rows=r,counts:()=>[reads,writes],advance:n=>now+=n};}
test('wrong account never releases',async()=>{const f=fixture();assert.equal((await f.c.run({...scope,accountId:'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'})).status,'RECONCILIATION_REQUIRED');assert.deepEqual(f.counts(),[1,0]);});
test('wrong order never releases',async()=>{const f=fixture();assert.equal((await f.c.run({...scope,reservationId:'shd_'+'b'.repeat(32)})).status,'RECONCILIATION_REQUIRED');assert.deepEqual(f.counts(),[1,0]);});
test('global cache cannot satisfy scoped request',async()=>{const f=fixture();await f.c.run();f.setRows([]);assert.equal((await f.c.run(scope)).status,'RECONCILIATION_REQUIRED');assert.deepEqual(f.counts(),[2,1]);});
test('same scope single flight; different scope held',async()=>{const f=fixture();const a=f.c.run(scope);assert.equal(a,f.c.run(scope));assert.equal((await f.c.run()).status,'RECONCILIATION_REQUIRED');await a;assert.deepEqual(f.counts(),[1,1]);});
test('invalid scope does no IO',async()=>{const f=fixture();assert.equal((await f.c.run(null)).status,'RECONCILIATION_REQUIRED');assert.deepEqual(f.counts(),[0,0]);});
test('clock rollback invalidates cached result',async()=>{const f=fixture();await f.c.run(scope);f.setRows([]);f.advance(-1);assert.equal((await f.c.run(scope)).status,'RECONCILIATION_REQUIRED');assert.deepEqual(f.counts(),[2,1]);});
