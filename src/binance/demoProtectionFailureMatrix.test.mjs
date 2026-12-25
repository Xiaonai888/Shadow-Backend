import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoProtectionPreviewAction } from './demoProtectionPreviewAction.mjs';
import { createDemoProtectionHostBridge } from './demoProtectionHostBridge.mjs';

const scope={accountId:'12345678-1234-1234-1234-123456789abc',reservationId:`shd_${'a'.repeat(32)}`,symbol:'BTCUSDT'};
const req={method:'POST',admin:{role:'owner'},body:{...scope,pin:'1234'}};
const base={authorize:async()=>true,verifyPin:async()=>({ok:true}),enabled:()=>true};
const actionFor=inspect=>createDemoProtectionPreviewAction({...base,host:()=>({inspect})});

for(const [name,inspect] of [
  ['upstream rejects',async()=>{throw Error('sensitive DB failure');}],
  ['null result',async()=>null],
  ['forged authorization',async()=>({status:'ARMED_SNAPSHOT',researchOnly:true,executionAllowed:true})],
  ['non-research result',async()=>({status:'READY',researchOnly:false,executionAllowed:false})],
  ['malformed status',async()=>({status:'OK_WITH_SECRETS!',researchOnly:true,executionAllowed:false})],
])test(`fail closed: ${name}`,async()=>{
  const response=await actionFor(inspect)(req);
  assert.equal(response.status,503);
  assert.equal(response.body.executionAllowed,false);
  assert.equal(response.body.researchOnly,true);
  assert.doesNotMatch(JSON.stringify(response),/sensitive DB failure/);
});

test('disabled switch after PIN prevents host construction',async()=>{
  let checks=0,constructed=0;
  const action=createDemoProtectionPreviewAction({...base,enabled:()=>++checks===1,host:()=>{constructed++;return {inspect:async()=>({status:'READY'})};}});
  assert.equal((await action(req)).status,503);
  assert.equal(constructed,0);
});

test('host bridge strips data fields and rejects runtime execution approval',async()=>{
  const h=createDemoProtectionHostBridge({authorize:async()=>true,enabled:()=>true,runtime:{inspect:async()=>({status:'ARMED_SNAPSHOT',researchOnly:true,executionAllowed:true,secret:'should-not-leak'})}});
  assert.deepEqual(await h.inspect(scope),{status:'INVALID_RESULT',researchOnly:true,executionAllowed:false});
});

test('host bridge never returns runtime secret fields even on safe status',async()=>{
  const h=createDemoProtectionHostBridge({authorize:async()=>true,enabled:()=>true,runtime:{inspect:async()=>({status:'HOLD_RECEIPT_PREVIEW',researchOnly:true,executionAllowed:false,secret:'secret'})}});
  assert.deepEqual(await h.inspect(scope),{status:'HOLD_RECEIPT_PREVIEW',researchOnly:true,executionAllowed:false});
});
