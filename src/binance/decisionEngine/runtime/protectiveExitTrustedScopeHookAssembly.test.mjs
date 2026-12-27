import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectiveExitTrustedScopeHookAssembly} from './protectiveExitTrustedScopeHookAssembly.mjs';
const account='11111111-1111-4111-8111-111111111111';
const reservationId='shd_'+'a'.repeat(32);
const symbol='BTCUSDT';
function fixture({enabled=true,staging=true,status='HOLD_RECEIPT_PREVIEW'}={}){
 let reads=0,inspect=0,stopRequests=0;
 const client={schema(){return {from(n){const q={select(){return q;},eq(){return q;},limit(){return q;},
    then(resolve,reject){return Promise.resolve({data:[{reservation_id:reservationId,account_id:account,symbol}],error:null}).then(resolve,reject);},
    async maybeSingle(){return {data:n==='binance_bot_active_account'?{account_id:account}:{id:account,connected:true},error:null};}};return q;}}}};
 const reader={async read(s){reads++;return {...s,status:'ARMED_SNAPSHOT',researchOnly:true,executionAllowed:false};}};
 const fixed={async inspect(s){inspect++;return {...s,status,researchOnly:true,executionAllowed:false,exchangeEventVerified:false};}};
 const assembly=createProtectiveExitTrustedScopeHookAssembly({client,reader,accountId:account,fixed,
  enabled:()=>enabled,isolatedStaging:()=>staging,clock:()=>600100});
 return {assembly,stats:()=>({reads,inspect,stopRequests})};
}
test('default disabled does not read or create scheduler',async()=>{const f=fixture({enabled:false});assert.equal((await f.assembly.hook.observe(600000)).status,'DISABLED');assert.deepEqual(f.stats(),{reads:0,inspect:0,stopRequests:0});assert.equal(f.assembly.hook.start,undefined);});
test('one trusted armed scope yields non-executable hold monitoring',async()=>{const f=fixture();const x=await f.assembly.hook.observe(600000);assert.equal(x.status,'NO_ACTION_MONITOR_ONLY');assert.equal(x.executionAllowed,false);assert.equal(f.stats().inspect,1);assert.equal(f.assembly.hook.reserve,undefined);await f.assembly.close();});
test('fixed stop loss remains manual review, never sends order',async()=>{const f=fixture({status:'STOP_LOSS_RECEIPT_PREVIEW'});const x=await f.assembly.hook.observe(600000);assert.equal(x.status,'FIXED_SIGNAL_MANUAL_REVIEW');assert.equal(x.submitAllowed,false);assert.equal(x.releaseAllowed,false);await f.assembly.close();});
test('isolation disabled does not touch DB or market',async()=>{const f=fixture({staging:false});assert.equal((await f.assembly.hook.observe(600000)).status,'DISABLED');assert.equal(f.stats().reads,0);});
test('close revokes hook, no restart after close',async()=>{const f=fixture();const a=f.assembly;await a.close();assert.equal((await a.hook.observe(600000)).status,'DISABLED');assert.equal(a.diagnostics().driver.stopped,true);assert.equal(a.diagnostics().scope.closed,true);});
test('assembly fails closed on bad dependencies',()=>{assert.throws(()=>createProtectiveExitTrustedScopeHookAssembly(),/INVALID_TRUSTED_PROTECTIVE_HOOK/);});
