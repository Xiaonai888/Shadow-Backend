import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoLimitRecoveryHandoff} from './demoLimitRecoveryHandoff.mjs';
const id='shd_'+'a'.repeat(32);
test('passes exact order ID to recovery once',async()=>{let n=0;const h=createDemoLimitRecoveryHandoff({enabled:()=>true,dispatch:{run:async()=>({status:'ACKNOWLEDGED',orderId:id,executionAllowed:false})},recovery:{run:async v=>{assert.equal(v,id);n++;return {status:'RELEASED'};}}});const r=await h.run(id);assert.equal(r.executionAllowed,false);assert.equal(r.status,'RECOVERY_REQUIRED');await h.run(id);assert.equal(n,1);});
test('recovery exception retains ID',async()=>{const h=createDemoLimitRecoveryHandoff({enabled:()=>true,dispatch:{run:async()=>({status:'RECONCILIATION_REQUIRED',orderId:id})},recovery:{run:async()=>{throw Error('offline');}}});assert.deepEqual(await h.run(id),{status:'RECOVERY_REQUIRED',executionAllowed:false,orderId:id,recoveryObserved:'UNAVAILABLE'});});
