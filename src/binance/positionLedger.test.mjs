import test from 'node:test';
import assert from 'node:assert/strict';
import {createPositionEventIngest} from './positionEventIngest.mjs';
import {createPositionReportStore} from './positionReportStore.mjs';
import {comparePositionSnapshot} from './positionLedgerChecks.mjs';

const ACCOUNT='11111111-1111-4111-8111-111111111111';
const OTHER='22222222-2222-4222-8222-222222222222';
const ID='shd_'+'a'.repeat(32);
const reservation={id:ID,account_id:ACCOUNT,symbol:'BTCUSDT',side:'BUY'};
const t1=Date.UTC(2026,11,22,23,59,59);
const t2=Date.UTC(2026,11,23,0,0,1);
const trades=[
  {id:10,orderId:9,symbol:'BTCUSDT',isBuyer:true,qty:'1',quoteQty:'20',commission:'0.01',commissionAsset:'BTC',time:t1},
  {id:11,orderId:9,symbol:'BTCUSDT',isBuyer:true,qty:'1',quoteQty:'22',commission:'0.02',commissionAsset:'BTC',time:t2}
];
const order={clientOrderId:ID,orderId:9,symbol:'BTCUSDT',side:'BUY',status:'FILLED',executedQty:'2',cummulativeQuoteQty:'42'};
function make({rows=trades,ord=order,write=true,probeDelay=0,market={base:'BTC',quote:'USDT'}}={}){
  const calls=[]; let credentialsCalls=0;
  const client={schema(name){assert.equal(name,'public');return {async rpc(fn,args){calls.push({fn,args});return {data:write,error:null};}};}};
  const app=createPositionEventIngest({client,
    clock:()=>t2+1000,
    probe:async()=>{if(probeDelay)await new Promise(r=>setTimeout(r,probeDelay));return {order:ord,trades:rows};},
    credentialsFor:async id=>{credentialsCalls++;assert.equal(id,ACCOUNT);return {apiKey:'secret-do-not-log',secret:'key'};},
    marketFor:async()=>market
  });
  return {app,calls,get credentialsCalls(){return credentialsCalls;}};
}

test('records verified trades in exchange time order, including across UTC days',async()=>{
  const m=make({rows:[trades[1],trades[0]]});
  const r=await m.app.run(reservation);
  assert.deepEqual(r,{status:'RECORDED',count:2,executionAllowed:false});
  assert.equal(m.calls.length,2);
  assert.equal(m.calls[0].args.p_trade_id,'10');
  assert.equal(m.calls[1].args.p_trade_id,'11');
  assert.equal(m.calls[0].args.p_executed_at,new Date(t1).toISOString());
  assert.equal(m.calls[1].args.p_executed_at,new Date(t2).toISOString());
});

test('invalid reservation fails before credentials/network',async()=>{
  const m=make();const r=await m.app.run({...reservation,account_id:OTHER,id:'bad'});
  assert.equal(r.status,'RECONCILIATION_REQUIRED');assert.equal(m.credentialsCalls,0);assert.equal(m.calls.length,0);
});

test('failed full-fill reconciliation blocks every DB write',async()=>{
  const m=make({ord:{...order,executedQty:'3'}});
  assert.equal((await m.app.run(reservation)).status,'RECONCILIATION_REQUIRED');assert.equal(m.calls.length,0);
});

test('mismatched client order ID cannot record',async()=>{
  const m=make({ord:{...order,clientOrderId:'wrong'}});
  assert.equal((await m.app.run(reservation)).status,'RECONCILIATION_REQUIRED');assert.equal(m.calls.length,0);
});

test('third-asset fee fails closed without writes',async()=>{
  const m=make({rows:[{...trades[0],commissionAsset:'BNB'},trades[1]]});
  assert.equal((await m.app.run(reservation)).status,'RECONCILIATION_REQUIRED');assert.equal(m.calls.length,0);
});

test('exchange time is mandatory, not database ingestion time',async()=>{
  const m=make({rows:[{...trades[0],time:undefined},trades[1]]});
  assert.equal((await m.app.run(reservation)).status,'RECONCILIATION_REQUIRED');assert.equal(m.calls.length,0);
});

test('write error fails closed and keeps execution disabled',async()=>{
  const m=make({write:false});
  assert.deepEqual(await m.app.run(reservation),{status:'RECONCILIATION_REQUIRED',executionAllowed:false});
  assert.equal(m.calls.length,1);
});

test('more than 20 trades requires explicit bounded reconciliation',async()=>{
  const m=make({rows:Array.from({length:21},(_,i)=>({...trades[0],id:i+50}))});
  assert.equal((await m.app.run(reservation)).status,'RECONCILIATION_REQUIRED');assert.equal(m.calls.length,0);
});

test('simultaneous runs do not double-submit',async()=>{
  const m=make({probeDelay:25});const first=m.app.run(reservation);const second=await m.app.run(reservation);
  assert.deepEqual(second,{status:'BUSY',executionAllowed:false});await first;
  assert.equal(m.calls.length,2);
});

test('snapshot and daily report use account scope and limit 10',async()=>{
  const calls=[];const client={schema:s=>({rpc:async(f,a)=>{calls.push([s,f,a]);return {data:[],error:null};}})};
  const s=createPositionReportStore(client);
  await s.daily(ACCOUNT,{limit:10,before:'2026-12-23'});await s.positions(OTHER,{limit:2});
  assert.deepEqual(calls[0],['public','binance_bot_daily_position_pnl',{p_account:ACCOUNT,p_limit:10,p_before:'2026-12-23'}]);
  assert.equal(calls[1][2].p_account,OTHER);
  assert.throws(()=>s.daily(ACCOUNT,{limit:11}),/INVALID_LIMIT/);
  assert.throws(()=>s.daily(ACCOUNT,{before:'2026-02-30'}),/INVALID_CURSOR/);
});

test('report rejects too many database rows',async()=>{
  const client={schema:()=>({rpc:async()=>({data:Array.from({length:11},()=>({})),error:null})})};
  await assert.rejects(createPositionReportStore(client).positions(ACCOUNT),/UNAVAILABLE/);
});

test('snapshot mismatch guard checks account, symbol and exact decimals',()=>{
  const a={accountId:ACCOUNT,symbol:'BTCUSDT',quantity:'1.500',cost:'25.00'};
  assert.deepEqual(comparePositionSnapshot(a,{...a,quantity:'1.5',cost:'25'}),{ok:true,reason:null});
  assert.equal(comparePositionSnapshot(a,{...a,accountId:OTHER}).reason,'SCOPE_MISMATCH');
  assert.equal(comparePositionSnapshot(a,{...a,quantity:'1.4'}).reason,'QUANTITY_MISMATCH');
  assert.equal(comparePositionSnapshot(a,{...a,cost:'24'}).reason,'COST_MISMATCH');
});
