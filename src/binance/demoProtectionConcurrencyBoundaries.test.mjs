import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoProtectionPreviewAction } from './demoProtectionPreviewAction.mjs';
import { createDemoProtectionHostLifecycle } from './demoProtectionHostLifecycle.mjs';

const scope={accountId:'12345678-1234-1234-1234-123456789abc',reservationId:`shd_${'a'.repeat(32)}`,symbol:'BTCUSDT'};
const req={method:'POST',admin:{role:'owner'},body:{...scope,pin:'1234'}};
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};

test('one in-flight preview rejects concurrent request without second inspection',async()=>{
  const d=deferred();let inspections=0;
  const action=createDemoProtectionPreviewAction({enabled:()=>true,authorize:async()=>true,verifyPin:async()=>({ok:true}),host:()=>({inspect:async()=>{inspections++;await d.promise;return {status:'NOT_FOUND',researchOnly:true,executionAllowed:false};}})});
  const first=action(req);
  for(let i=0;i<8&&inspections===0;i++)await Promise.resolve();
  assert.equal(inspections,1);
  const second=await action(req);
  assert.equal(second.status,429);assert.equal(second.body.error,'BUSY');assert.equal(inspections,1);
  d.resolve();assert.equal((await first).status,200);
});

test('lifecycle serializes requests and close disables future invocations',async()=>{
  const d=deferred();let calls=0;
  const lifecycle=createDemoProtectionHostLifecycle({env:{BINANCE_DEMO_PROTECTION_PREVIEW:'true'},createHost:()=>({inspect:async()=>{calls++;await d.promise;return {status:'NOT_FOUND',researchOnly:true,executionAllowed:false};}})});
  const first=lifecycle.inspect(scope);
  assert.equal(calls,1);
  assert.equal((await lifecycle.inspect(scope)).status,'BUSY');
  lifecycle.close();d.resolve();
  assert.equal((await first).status,'DISABLED');
  assert.equal((await lifecycle.inspect(scope)).status,'DISABLED');
  assert.equal(calls,1);
});

test('lifecycle remains default-disabled without constructing host',async()=>{
  let calls=0;
  const lifecycle=createDemoProtectionHostLifecycle({env:{},createHost:()=>{calls++;throw Error('unexpected');}});
  assert.equal((await lifecycle.inspect(scope)).status,'DISABLED');assert.equal(calls,0);
});
