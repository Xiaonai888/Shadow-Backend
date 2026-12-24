import test from 'node:test';
import assert from 'node:assert/strict';
import {createCentralRecovery} from './centralRecovery.mjs';
import {createOrderRecovery} from './orderRecovery.mjs';

const reservation={id:'shd_'+'a'.repeat(32),account_id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',symbol:'BTCUSDT',side:'BUY'};
test('central recovery never releases after failed position verification', async()=>{
  let released=0;
  const r=createCentralRecovery({store:{pending:async()=>[reservation]},accounting:{run:async()=>({status:'ACCOUNTED'})},ingest:{run:async()=>({status:'RECORDED'})},verify:async()=>({status:'RECONCILIATION_REQUIRED'}),release:async()=>{released++;return {status:'RELEASED'};}});
  assert.equal((await r.run()).status,'RECONCILIATION_REQUIRED');assert.equal(released,0);
});
test('central recovery never releases after accounting failure', async()=>{
  let ingested=0,released=0;
  const r=createCentralRecovery({store:{pending:async()=>[reservation]},accounting:{run:async()=>({status:'RECONCILIATION_REQUIRED'})},ingest:{run:async()=>{ingested++;return {status:'RECORDED'};}},verify:async()=>({status:'VERIFIED'}),release:async()=>{released++;return {status:'RELEASED'};}});
  assert.equal((await r.run()).status,'RECONCILIATION_REQUIRED');assert.equal(ingested,0);assert.equal(released,0);
});
test('old status probe does not treat FILLED as reconciled release',async()=>{
  let releases=0;
  const r=createOrderRecovery({store:{pending:async()=>[reservation],markUnknown:async()=>{releases++;return true;}},credentialsFor:async()=>({}),probe:async()=>({status:'FILLED'})});
  assert.equal((await r.check()).status,'RECONCILIATION_REQUIRED');assert.equal(releases,0);
});
