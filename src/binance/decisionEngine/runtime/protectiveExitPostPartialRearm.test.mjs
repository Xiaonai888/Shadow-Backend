import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectiveExitPostPartialRearm} from './protectiveExitPostPartialRearm.mjs';
import {createProtectiveExitPostPartialReadback} from './protectiveExitPostPartialReadback.mjs';

const scope={accountId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
 entryReservationId:'shd_'+'1'.repeat(32),exitReservationId:'shd_'+'2'.repeat(32),symbol:'BTCUSDT'};
const before='2026-01-01T10:00:00.000Z',after='2026-01-02T10:00:00.000Z';
function evidence(){return {
 history:{account_id:scope.accountId,entry_reservation_id:scope.entryReservationId,
  exit_reservation_id:scope.exitReservationId,remaining_quantity:'0.399',
  claim_snapshot:{account_id:scope.accountId,entry_reservation_id:scope.entryReservationId,
   exit_reservation_id:scope.exitReservationId,symbol:scope.symbol,
   bound_last_trade_id:11,bound_last_executed_at:before}},
 order:{id:scope.exitReservationId,account_id:scope.accountId,symbol:scope.symbol,
  side:'SELL',state:'RECONCILED',quantity:'1'},
 state:{reservation_id:scope.entryReservationId,account_id:scope.accountId,symbol:scope.symbol,
  quantity:'0.399',last_trade_id:'22',last_executed_at:after,
  armed_trade_id:'11',armed_executed_at:before},
 position:{account_id:scope.accountId,symbol:scope.symbol,base_asset:'BTC',quote_asset:'USDT',
  quantity:'0.399',last_trade_id:'22',last_executed_at:after},
};}
function database({pending=[],verified=true,rpcResult=true,positionQuantity='0.399'}={}){
 const calls=[];let data=evidence();data.position.quantity=positionQuantity;
 const tables={binance_bot_protective_exit_history:[data.history],
  binance_bot_order_reservations:[data.order],binance_bot_protective_state:[data.state],
  binance_bot_positions:[data.position],binance_bot_protective_exit_claims:[]};
 const client={schema(name){assert.equal(name,'public');return {
  from(table){const filters=[];calls.push(['read',table]);const q={
   select:()=>q,eq:(key,value)=>{filters.push([key,value]);return q;},
   limit:async()=>({data:tables[table].filter(row=>filters.every(([k,v])=>row[k]===v)).slice(0,2)})};
   return q;
  },
  async rpc(name,args){calls.push(['rpc',name,args]);if(name==='binance_bot_pending_order')return {data:pending};
   if(name==='binance_bot_verify_settled_partial_sell')return {data:verified};
   if(name==='binance_bot_arm_protective_revision')return {data:rpcResult};
   throw Error('UNEXPECTED_RPC');}
 }}};
 return {client,calls,tables};
}
const approved=async()=>true;
const on={enabled:()=>true,isolatedStaging:()=>true,approved};

test('default off prevents SQL reads and manual rearm',async()=>{
 const db=database(),run=createProtectiveExitPostPartialRearm({client:db.client});
 assert.equal((await run.run(scope)).status,'DISABLED');assert.deepEqual(db.calls,[]);
});
test('bounded readback uses original SQL 198 proof and no writes',async()=>{
 const db=database(),reader=createProtectiveExitPostPartialReadback(db.client);
 const r=await reader.inspect(scope);
 assert.equal(r.status,'PARTIAL_EXIT_REARM_REVIEW_READY');
 assert.equal(db.calls.filter(x=>x[0]==='read').length,5);
 assert.deepEqual(db.calls.filter(x=>x[0]==='rpc').map(x=>x[1]),
  ['binance_bot_pending_order','binance_bot_verify_settled_partial_sell']);
});
test('one manual approval, two readbacks and one SQL 114 rearm; never auto retry',async()=>{
 const db=database(),run=createProtectiveExitPostPartialRearm({client:db.client,...on});
 assert.equal((await run.run(scope)).status,'REARM_REPORTED_AUDIT_REQUIRED');
 const rpcs=db.calls.filter(x=>x[0]==='rpc').map(x=>x[1]);
 assert.deepEqual(rpcs,['binance_bot_pending_order','binance_bot_verify_settled_partial_sell',
  'binance_bot_pending_order','binance_bot_verify_settled_partial_sell',
  'binance_bot_arm_protective_revision']);
 assert.equal((await run.run(scope)).status,'MANUAL_RECONCILIATION_REQUIRED');
 assert.equal(db.calls.filter(x=>x[1]==='binance_bot_arm_protective_revision').length,1);
});
test('no approval means no write',async()=>{
 const db=database(),run=createProtectiveExitPostPartialRearm({client:db.client,...on,
 approved:async()=>false});
 assert.equal((await run.run(scope)).status,'APPROVAL_REQUIRED');
 assert.equal(db.calls.some(x=>x[1]==='binance_bot_arm_protective_revision'),false);
});
test('SQL verifier denial, pending order or changed position never writes',async()=>{
 for(const opts of [{verified:false},{pending:[{id:'shd_'+'3'.repeat(32)}]},
   {positionQuantity:'0.400'}]){
  const db=database(opts),run=createProtectiveExitPostPartialRearm({client:db.client,...on});
  assert.equal((await run.run(scope)).status,'EVIDENCE_REJECTED');
  assert.equal(db.calls.some(x=>x[1]==='binance_bot_arm_protective_revision'),false);
 }
});
test('revoke while operator approval awaits blocks SQL 114',async()=>{
 const db=database();let active=true;let resolve;
 const pendingApproval=new Promise(r=>{resolve=r;});
 const run=createProtectiveExitPostPartialRearm({client:db.client,...on,
 enabled:()=>active,approved:()=>pendingApproval});
 const request=run.run(scope);
 for(let i=0;i<20&&db.calls.filter(x=>x[0]==='rpc').length<2;i++)await Promise.resolve();
 active=false;resolve(true);
 assert.ok(['DISABLED','APPROVAL_REQUIRED'].includes((await request).status));
 assert.equal(db.calls.some(x=>x[1]==='binance_bot_arm_protective_revision'),false);
});
test('SQL false is reconciliation-required and not retried',async()=>{
 const db=database({rpcResult:false}),run=createProtectiveExitPostPartialRearm({client:db.client,...on});
 assert.equal((await run.run(scope)).status,'REARM_RECONCILIATION_REQUIRED');
 assert.equal((await run.run(scope)).status,'MANUAL_RECONCILIATION_REQUIRED');
 assert.equal(db.calls.filter(x=>x[1]==='binance_bot_arm_protective_revision').length,1);
});
test('concurrent explicit calls cannot overlap',async()=>{
 const db=database();let resolve;
 const latch=new Promise(r=>{resolve=r;});
 const run=createProtectiveExitPostPartialRearm({client:db.client,...on,approved:()=>latch});
 const first=run.run(scope);
 assert.equal((await run.run(scope)).status,'BUSY');
 resolve(true);assert.equal((await first).status,'REARM_REPORTED_AUDIT_REQUIRED');
});
