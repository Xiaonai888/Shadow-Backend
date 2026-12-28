import test from 'node:test';
import assert from 'node:assert/strict';
import {orderIntent} from './orderIntent.mjs';
import {createDemoRiskProtectedHandoffAssembly} from './demoRiskProtectedHandoffAssembly.mjs';

const input=Object.freeze({accountId:'12345678-1234-1234-1234-123456789abc',decisionId:'trusted-decision',symbol:'BTCUSDT',side:'BUY',quantity:'0.001'});
const identity=orderIntent(input);
const plan=Object.freeze({entryPrice:'50000',stopPrice:'49000',targetPrice:'51000'});
function fixture(patch={}) {
 const calls=[];
 const state={enabled:true,isolated:true,activeId:input.accountId,pending:[],
   write:true,reserveDelay:null,claimPatch:{},draftPatch:{},pendingError:false,
   accountThrows:false,risk:true,postRisk:true,plan,...patch};
 const client={schema(name){assert.equal(name,'public');return {
  async rpc(name,args){calls.push(name);
   if(name==='binance_bot_pending_order')return state.pendingError?{error:{message:'offline'}}:{data:state.pending};
   if(name==='binance_bot_reserve_demo_risk_protected'){
    assert.deepEqual(args,{p_account:identity.accountId,p_id:identity.id,p_symbol:identity.symbol,
     p_quantity:identity.quantity,p_entry:plan.entryPrice,p_stop:plan.stopPrice,p_target:plan.targetPrice});
    if(state.reserveDelay)await state.reserveDelay;
    return {data:state.write};
   }
   assert.fail('unexpected RPC '+name);
  },
  from(table){calls.push('read:'+table);const eqs={};
   const q={select(){return q;},eq(k,v){eqs[k]=v;return q;},limit(n){assert.equal(n,2);return q;},
    then(resolve,reject){assert.equal(eqs.account_id,identity.accountId);
     let row;
     if(table==='binance_bot_order_reservations'){
      assert.equal(eqs.id,identity.id);
      row={id:identity.id,account_id:identity.accountId,symbol:identity.symbol,side:'BUY',state:'RESERVED',quantity:identity.quantity,...state.claimPatch};
     }else if(table==='binance_bot_protective_drafts'){
      assert.equal(eqs.reservation_id,identity.id);
      row={reservation_id:identity.id,account_id:identity.accountId,symbol:identity.symbol,
       entry_price:plan.entryPrice,stop_price:plan.stopPrice,target_price:plan.targetPrice,...state.draftPatch};
     }else assert.fail('unexpected table '+table);
     return Promise.resolve({data:[row]}).then(resolve,reject);
    }};return q;
  }
 };}};
 const deps={client,accountId:input.accountId,
  riskChecks:{beforeReservation:async()=>{calls.push('risk');return state.risk;},
   beforeSubmission:async()=>{calls.push('post-risk');return state.postRisk;}},
  activeAccount:{current:async()=>{calls.push('active');if(state.accountThrows)throw Error('offline');return {id:state.activeId};}},
  planFor:async()=>{calls.push('plan');return state.plan;},
  enabled:()=>state.enabled,isolatedStaging:()=>state.isolated};
 return {calls,state,deps,build:(overrides={})=>createDemoRiskProtectedHandoffAssembly({...deps,...overrides})};
}

test('disabled by default cannot stage or submit',async()=>{
 const f=fixture(),a=f.build({enabled:undefined,isolatedStaging:undefined});
 assert.equal((await a.stage(input)).status,'DISABLED');
 assert.deepEqual(f.calls,[]);
 assert.deepEqual(a.capabilities,{submit:false,retry:false,release:false,realTrading:false});
 assert.equal(a.submit,undefined);
});
test('staging opt-in is mandatory',async()=>{
 const f=fixture({isolated:false});assert.equal((await f.build().stage(input)).status,'DISABLED');
 assert.deepEqual(f.calls,[]);
});
test('readback plus independent post-reservation risk gives HELD only',async()=>{
 const f=fixture(),a=f.build();
 assert.deepEqual(await a.stage(input),{status:'PROTECTED_RESERVATION_VERIFIED_HELD',executionAllowed:false,retryAllowed:false,releaseAllowed:false});
 assert.deepEqual(f.calls,['active','binance_bot_pending_order','active','plan','risk','active',
  'binance_bot_reserve_demo_risk_protected','read:binance_bot_order_reservations',
  'read:binance_bot_protective_drafts','active','post-risk','active']);
 assert.equal((await a.stage(input)).status,'RECONCILIATION_REQUIRED');
 assert.equal(f.calls.filter(v=>v==='binance_bot_reserve_demo_risk_protected').length,1);
});
test('post-reservation risk veto blocks verified HELD; no retry',async()=>{
 const f=fixture({postRisk:false}),a=f.build();
 assert.equal((await a.stage(input)).status,'RECONCILIATION_REQUIRED');
 assert.equal((await a.stage(input)).status,'RECONCILIATION_REQUIRED');
 assert.equal(f.calls.filter(v=>v==='binance_bot_reserve_demo_risk_protected').length,1);
});
test('pending unresolved order blocks write',async()=>{
 const f=fixture({pending:[{id:'shd_'+'a'.repeat(32)}]});
 assert.equal((await f.build().stage(input)).status,'RECOVERY_REQUIRED');
 assert.deepEqual(f.calls,['active','binance_bot_pending_order']);
});
test('pending RPC failure blocks write',async()=>{
 const f=fixture({pendingError:true});
 assert.equal((await f.build().stage(input)).status,'PREFLIGHT_UNAVAILABLE');
 assert.equal(f.calls.includes('binance_bot_reserve_demo_risk_protected'),false);
});
test('only trusted account and BUY scope accepted',async()=>{
 const f=fixture(),a=f.build();
 for(const bad of [{...input,side:'SELL'},{...input,accountId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'},
  {...input,id:'shd_'+'a'.repeat(32)}])assert.equal((await a.stage(bad)).status,'INVALID_SCOPE');
 assert.deepEqual(f.calls,[]);
});
test('invalid geometry or risk blocks before SQL',async()=>{
 for(const patch of [{plan:{...plan,stopPrice:'50001'}},{risk:false}]){
  const f=fixture(patch);
  assert.equal((await f.build().stage(input)).status,patch.risk===false?'RISK_BLOCKED':'PLAN_UNAVAILABLE');
  assert.equal(f.calls.includes('binance_bot_reserve_demo_risk_protected'),false);
 }
});
test('account switch and failures deny before SQL',async()=>{
 for(const patch of [{activeId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'},{accountThrows:true}]){
  const f=fixture(patch);
  assert.equal((await f.build().stage(input)).status,'ACCOUNT_CHANGED');
  assert.deepEqual(f.calls,['active']);
 }
});
test('SQL denial is ambiguous and never retried',async()=>{
 const f=fixture({write:false}),a=f.build();
 assert.equal((await a.stage(input)).status,'RECONCILIATION_REQUIRED');
 assert.equal((await a.stage(input)).status,'RECONCILIATION_REQUIRED');
 assert.equal(f.calls.filter(x=>x==='binance_bot_reserve_demo_risk_protected').length,1);
});
test('wrong claim quantity or protection blocks verification',async()=>{
 for(const patch of [{claimPatch:{quantity:'0.002'}},{draftPatch:{target_price:'51001'}},{claimPatch:{state:'UNKNOWN'}}]){
  const f=fixture(patch);
  assert.equal((await f.build().stage(input)).status,'RECONCILIATION_REQUIRED');
  assert.equal(f.calls.includes('post-risk'),false);
 }
});
test('disabled during SQL write never reports successful verification',async()=>{
 const f=fixture();f.state.reserveDelay={then(resolve){f.state.enabled=false;resolve();}};
 assert.equal((await f.build().stage(input)).status,'RECONCILIATION_REQUIRED');
 assert.equal(f.calls.some(x=>x.startsWith('read:')),false);
});
test('concurrency reserves at most once',async()=>{
 let release;const block=new Promise(resolve=>release=resolve);
 const f=fixture({reserveDelay:block}),a=f.build();
 const first=a.stage(input);
 assert.equal((await a.stage(input)).status,'BUSY');
 release();
 assert.equal((await first).status,'PROTECTED_RESERVATION_VERIFIED_HELD');
 assert.equal(f.calls.filter(x=>x==='binance_bot_reserve_demo_risk_protected').length,1);
});
test('missing dependencies fail construction',()=>{
 assert.throws(()=>createDemoRiskProtectedHandoffAssembly({}),/INVALID_PROTECTED_HANDOFF_DEPENDENCIES/);
});
