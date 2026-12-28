import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoLimitRecoveryHandoff} from './demoLimitRecoveryHandoff.mjs';
const id='shd_'+'a'.repeat(32);
for(const status of ['ACKNOWLEDGED','RECONCILIATION_REQUIRED'])test(status+' invokes recovery once without claiming release',async()=>{
 let d=0,r=0;const h=createDemoLimitRecoveryHandoff({enabled:()=>true,dispatch:{run:async()=>{d++;return {status,orderId:id};}},recovery:{run:async()=>{r++;return {status:'RELEASED'};}}});
 assert.equal((await h.run(id)).status,'RECOVERY_REQUIRED');await h.run(id);assert.equal(d,1);assert.equal(r,1);
});
test('default off',async()=>{const h=createDemoLimitRecoveryHandoff({dispatch:{run:()=>assert.fail()},recovery:{run:()=>assert.fail()}});assert.equal((await h.run(id)).status,'DISABLED');});
test('wrong scope blocks recovery',async()=>{const h=createDemoLimitRecoveryHandoff({enabled:()=>true,dispatch:{run:async()=>({status:'ACKNOWLEDGED',orderId:'wrong'})},recovery:{run:()=>assert.fail()}});assert.equal((await h.run(id)).status,'RECOVERY_REQUIRED');});
test('ambiguous dispatch exception never resubmits',async()=>{let n=0;const h=createDemoLimitRecoveryHandoff({enabled:()=>true,dispatch:{run:async()=>{n++;throw Error();}},recovery:{run:()=>assert.fail()}});await h.run(id);await h.run(id);assert.equal(n,1);});
