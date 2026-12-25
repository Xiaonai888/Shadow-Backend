import test from 'node:test';
import assert from 'node:assert/strict';
import { reconcileFills } from '../../fillAccounting.mjs';
import { prepareReconciledOrderAudit, auditReconciledOrder } from './reconciledOrderAudit.mjs';
import { createReconciledOrderAuditReader } from './reconciledOrderAuditReader.mjs';

const scope={accountId:'12345678-1234-1234-1234-123456789abc',
  reservationId:'shd_'+ 'a'.repeat(32),symbol:'BTCUSDT',side:'BUY'};
const reservation={id:scope.reservationId,account_id:scope.accountId,symbol:scope.symbol,
  side:scope.side,quantity:'1',state:'RECONCILED'};
const verified={status:'VERIFIED',executionAllowed:false};
function row(status='FILLED',quantity='1',quote='100') {
  const trades=quantity==='0'?[]:[{id:'5',orderId:'42',symbol:scope.symbol,
    isBuyer:true,qty:quantity,quoteQty:quote,commissionAsset:'USDT',commission:'0.1'}];
  return {reservation_id:scope.reservationId,account_id:scope.accountId,
    summary:reconcileFills({orderId:'42',symbol:scope.symbol,side:'BUY',
      status,executedQty:quantity,cummulativeQuoteQty:quote},trades)};
}
const audit=(fillRow=row(),r=reservation,verification=verified,s=scope)=>
  auditReconciledOrder({scope:s,reservation:r,fillRow,verification});

test('uses actual fillAccounting output and normalizes trailing zeros exactly',()=>{
  const out=audit();
  assert.equal(out.status,'RECONCILED_ORDER_AUDIT_READY');
  assert.equal(out.outcome,'FULL_FILL');
  assert.equal(out.filledQuantity,'1');
  assert.deepEqual(out.fees,{USDT:'0.1'});
  assert.equal(out.executionAllowed,false);
  assert.equal(out.releaseClaim,false);
});
test('terminal partial and zero-fill are separately reported, never released',()=>{
  assert.equal(audit(row('CANCELED','0.25','25')).outcome,'PARTIAL_FILL');
  const zero=audit(row('EXPIRED','0','0'));
  assert.equal(zero.outcome,'ZERO_FILL');
  assert.equal(zero.releaseClaim,false);
});
test('rejects wrong account, symbol, side, reservation and pending/unknown state',()=>{
  for(const r of [{...reservation,account_id:'other'},{...reservation,symbol:'ETHUSDT'},
    {...reservation,side:'SELL'},{...reservation,id:'shd_'+'b'.repeat(32)},
    {...reservation,state:'UNKNOWN'},{...reservation,state:'RESERVED'}])
    assert.equal(audit(row(),r).accepted,false);
  assert.equal(audit({...row(),account_id:'other'}).accepted,false);
  assert.equal(audit({...row(),reservation_id:'wrong'}).accepted,false);
});
test('rejects overfill, incomplete full fill, numeric precision loss and nonterminal data',()=>{
  assert.equal(audit(row('CANCELED','2','200')).accepted,false);
  assert.equal(audit(row('FILLED','0.5','50')).accepted,false);
  assert.equal(audit(row(),{...reservation,quantity:1}).accepted,false);
  const f=row();
  for(const fields of [{status:'NEW'},{quantity:1},{tradeIds:['5','5']},
    {tradeIds:['01']},{tradeIds:[]},{fees:{BNB:'0.1'}},
    {fees:{USDT:'101'}},{quoteQuantity:'0'},{exchangeOrderId:42}])
    assert.equal(audit({...f,summary:{...f.summary,...fields}}).accepted,false);
  assert.equal(audit({...row('CANCELED','0','0'),summary:{...row('CANCELED','0','0').summary,fees:{USDT:'0'}}}).accepted,false);
});
test('absent or unverified ledger cannot grant accepted evidence',()=>{
  assert.equal(audit(row(),reservation,{status:'VERIFIED',executionAllowed:true}).accepted,false);
  assert.equal(audit(row(),reservation,{status:'RECONCILIATION_REQUIRED',executionAllowed:false}).accepted,false);
  assert.equal(prepareReconciledOrderAudit({scope,reservation,fillRow:row()}).accepted,false);
});
test('SELL records normalize the same exact quantities',()=>{
  const s={...scope,side:'SELL'},r={...reservation,side:'SELL'};
  const summary=reconcileFills({orderId:'42',symbol:'BTCUSDT',side:'SELL',status:'FILLED',
    executedQty:'1',cummulativeQuoteQty:'100'},[{id:'5',orderId:'42',symbol:'BTCUSDT',
      isBuyer:false,qty:'1',quoteQty:'100',commissionAsset:'USDT',commission:'0.1'}]);
  assert.equal(audit({...row(),summary},r,verified,s).outcome,'FULL_FILL');
});

function fake({r=reservation,f=row(),rpc=true,fail,wait}={}) {
  const calls=[];
  return {calls,client:{schema(name){
    assert.equal(name,'public');
    return {from(table){
      const info={table,filters:[],limit:null,columns:null};calls.push(info);
      const q={select(columns){info.columns=columns;return q;},
        eq(k,v){info.filters.push([k,v]);return q;},
        limit(n){info.limit=n;return q;},
        async maybeSingle(){
          if(wait)await wait;
          if(fail===table)return {error:{message:'private DB detail'}};
          return {data:table==='binance_bot_order_reservations'?r:f,error:null};
        }};
      return q;
    },async rpc(name,args){
      calls.push({rpc:name,args});
      assert.equal(name,'binance_bot_verify_position_order');
      assert.deepEqual(args,{p_account:scope.accountId,p_reservation:scope.reservationId});
      return {data:rpc,error:null};
    }};
  }}};
}
test('reader performs exactly two scoped reads and one existing verifier RPC',async()=>{
  const f=fake(),out=await createReconciledOrderAuditReader(f.client).read(scope);
  assert.equal(out.accepted,true);
  assert.equal(f.calls.length,3);
  assert.match(f.calls[0].columns,/quantity::text/);
  for(const c of f.calls.slice(0,2)){
    assert.equal(c.limit,1);
    assert.ok(!c.columns.includes('*'));
    assert.ok(c.filters.some(([k,v])=>k==='account_id'&&v===scope.accountId));
  }
  assert.deepEqual(f.calls[0].filters,[['id',scope.reservationId],['account_id',scope.accountId],
    ['symbol',scope.symbol],['side',scope.side]]);
  assert.deepEqual(f.calls[1].filters,[['reservation_id',scope.reservationId],['account_id',scope.accountId]]);
});
test('invalid scope performs no calls; unknown order stops after one read',async()=>{
  const f=fake({r:{...reservation,state:'UNKNOWN'}});
  const reader=createReconciledOrderAuditReader(f.client);
  assert.equal((await reader.read({...scope,side:'OTHER'})).status,'INVALID_SCOPE');
  assert.equal(f.calls.length,0);
  assert.equal((await reader.read(scope)).status,'RESERVATION_NOT_RECONCILED');
  assert.equal(f.calls.length,1);
});
test('malformed summary, missing rows, storage errors and false verifier all fail closed',async()=>{
  for(const options of [{f:null},{r:null},{f:{...row(),summary:{}}},
    {fail:'binance_bot_fill_summaries'},{rpc:false}]){
    const f=fake(options);
    const out=await createReconciledOrderAuditReader(f.client).read(scope);
    assert.equal(out.accepted,false);
    assert.equal(out.executionAllowed,false);
    assert.equal(out.releaseClaim,false);
    assert.ok(!JSON.stringify(out).includes('private DB detail'));
    if(options.rpc!==false)assert.equal(f.calls.filter(c=>c.rpc).length,0);
  }
});
test('concurrent calls fail BUSY without extra queries and recover afterwards',async()=>{
  let resume;
  const wait=new Promise(resolve=>{resume=resolve;});
  const f=fake({wait}),reader=createReconciledOrderAuditReader(f.client);
  const pending=reader.read(scope);
  assert.equal((await reader.read(scope)).status,'BUSY');
  assert.equal(f.calls.length,1);
  resume();
  assert.equal((await pending).accepted,true);
  assert.equal((await reader.read(scope)).accepted,true);
});
