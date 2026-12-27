import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectiveExitRecoveryPreflight} from './protectiveExitRecoveryPreflight.mjs';
const accountId='12345678-1234-1234-1234-123456789abc',entryReservationId='shd_'+'a'.repeat(32),
  exitReservationId='shd_'+'b'.repeat(32),symbol='BTCUSDT';
const scope={accountId,entryReservationId,exitReservationId,symbol};
function fixture({orderPatch={},claimPatch={},verify=true,failTable,duplicatedTable}={}){
  const calls=[];
  const order={id:exitReservationId,account_id:accountId,symbol,side:'SELL',state:'RECONCILED',quantity:'1.2000',...orderPatch};
  const claim={entry_reservation_id:entryReservationId,exit_reservation_id:exitReservationId,
    account_id:accountId,symbol,quantity:'1.2',...claimPatch};
  const client={schema(n){assert.equal(n,'public');return {
    from(table){return {select(columns){const where=[];const q={
      eq(k,v){where.push([k,v]);return q},
      async limit(n){assert.equal(n,2);calls.push({table,where,columns});
        if(table===failTable)return {error:{message:'db'}};
        const row=table==='binance_bot_order_reservations'?order:claim;
        if(duplicatedTable===table)return {data:[row,row]};
        return {data:[row]};}};return q;}}},
    async rpc(method,args){calls.push({method,args});assert.equal(method,'binance_bot_verify_position_order');
      return {data:verify,error:null};}
  }}};
  return {check:createProtectiveExitRecoveryPreflight(client),calls};
}
test('exact SELL reservation, claim and verified ledger preflight; no writes',async()=>{
  const f=fixture();const r=await f.check.inspect(scope);
  assert.equal(r.status,'PROTECTIVE_EXIT_RECOVERY_PRECHECK_VERIFIED');
  assert.equal(r.executionAllowed,false);assert.equal(r.submitAllowed,false);
  assert.deepEqual(f.calls.map(x=>x.table??x.method),[
    'binance_bot_order_reservations','binance_bot_protective_exit_claims','binance_bot_verify_position_order']);
});
test('invalid input performs zero SQL calls',async()=>{
 const f=fixture();for(const p of [{accountId:'bad'},{exitReservationId:entryReservationId},{symbol:'BTCUSD'}]){
   assert.equal((await f.check.inspect({...scope,...p})).status,'INVALID_SCOPE');}
 assert.equal(f.calls.length,0);
});
test('mismatched claim, side, state and quantities fail before ledger verification',async()=>{
 const variants=[{orderPatch:{side:'BUY'}},{orderPatch:{state:'UNKNOWN'}},
  {orderPatch:{quantity:'0.4'}},{orderPatch:{quantity:0.4}},
  {claimPatch:{entry_reservation_id:'shd_'+'c'.repeat(32)}},
  {claimPatch:{account_id:'bad'}}, {claimPatch:{quantity:'NaN'}}];
 for(const v of variants){const f=fixture(v);const r=await f.check.inspect(scope);
   assert.notEqual(r.status,'PROTECTIVE_EXIT_RECOVERY_PRECHECK_VERIFIED');
   assert.equal(f.calls.some(x=>x.method==='binance_bot_verify_position_order'),false);}
});
test('error and duplicate rows fail closed without verifier',async()=>{
 for(const table of ['binance_bot_order_reservations','binance_bot_protective_exit_claims']){
  for(const key of ['failTable','duplicatedTable']){
   const f=fixture({[key]:table});
   assert.notEqual((await f.check.inspect(scope)).status,'PROTECTIVE_EXIT_RECOVERY_PRECHECK_VERIFIED');
   assert.equal(f.calls.some(x=>x.method),false);}}
});
test('unverified ledger returns hold only',async()=>{
 const f=fixture({verify:false});const r=await f.check.inspect(scope);
 assert.equal(r.status,'LEDGER_VERIFICATION_REQUIRED');assert.equal(r.executionAllowed,false);
});
test('overlapping requests are single-flight',async()=>{
 let resume;const latch=new Promise(resolve=>resume=resolve),f=fixture();
 const original=f.check; // First request completes quickly; a dedicated slow verifier wrapper below.
 let entered;const entering=new Promise(resolve=>entered=resolve);
 const check=createProtectiveExitRecoveryPreflight({schema(n){return {
  from(table){return {select(){const q={eq(){return q;},async limit(){entered();await latch;return {data:[]};}};return q;}}},
  async rpc(){throw Error('must not reach verifier')}}}});
 const first=check.inspect(scope);await entering;
 assert.equal((await check.inspect(scope)).status,'PREFLIGHT_BUSY');resume();
 assert.equal((await first).status,'ORDER_NOT_UNIQUE');
 assert.equal(typeof original.inspect,'function');
});
