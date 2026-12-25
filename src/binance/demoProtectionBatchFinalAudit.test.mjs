import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoProtectionHostComposition} from './demoProtectionHostComposition.mjs';
import {createDemoProtectionPreviewAction} from './demoProtectionPreviewAction.mjs';

const scope={accountId:'12345678-1234-1234-1234-123456789abc',reservationId:`shd_${'a'.repeat(32)}`,symbol:'BTCUSDT'};
const req={method:'POST',admin:{role:'owner'},body:{...scope,pin:'1234'}};

test('safe action with disabled composed host never reads database or market',async()=>{
  let rpc=0,quotes=0;
  const host=createDemoProtectionHostComposition({client:{schema(){rpc++;throw Error('unexpected');}},authorize:async()=>true,fetcher:async()=>{quotes++;throw Error('unexpected');},env:{}});
  const action=createDemoProtectionPreviewAction({authorize:async()=>true,verifyPin:async()=>({ok:true}),enabled:()=>true,host:()=>host});
  const result=await action(req);
  assert.equal(result.status,503);assert.equal(result.body.status,'DISABLED');
  assert.equal(result.body.executionAllowed,false);assert.equal(rpc,0);assert.equal(quotes,0);
});

test('authorized but missing record remains report-only without HTTP calls',async()=>{
  let rpc=0,quotes=0;const now=1700000000000;
  const host=createDemoProtectionHostComposition({
    env:{BINANCE_DEMO_PROTECTION_PREVIEW:'true'},clock:()=>now,
    authorize:async()=>true,
    client:{schema(){return {async rpc(){rpc++;return {data:{...scope,mode:'SPOT_DEMO',status:'NOT_FOUND',researchOnly:true,executionAllowed:false,at:now},error:null};}};}},
    fetcher:async()=>{quotes++;throw Error('unexpected');},
  });
  const action=createDemoProtectionPreviewAction({authorize:async()=>true,verifyPin:async()=>({ok:true}),enabled:()=>true,host:()=>host});
  assert.deepEqual(await action(req),{status:200,body:{status:'NOT_FOUND',researchOnly:true,executionAllowed:false}});
  assert.equal(rpc,1);assert.equal(quotes,0);
});

test('invalid PIN never constructs composed host or makes database calls',async()=>{
  let constructs=0;
  const action=createDemoProtectionPreviewAction({authorize:async()=>true,verifyPin:async()=>({ok:false}),enabled:()=>true,host:()=>{constructs++;throw Error('unexpected');}});
  const result=await action(req);
  assert.equal(result.status,403);assert.equal(constructs,0);
});
