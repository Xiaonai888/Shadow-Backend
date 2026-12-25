import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoProtectionPreviewAction } from './demoProtectionPreviewAction.mjs';

const scope = Object.freeze({accountId:'12345678-1234-1234-1234-123456789abc',reservationId:`shd_${'a'.repeat(32)}`,symbol:'BTCUSDT'});
const request = overrides => ({method:'POST',admin:{role:'owner'},body:{...scope,pin:'1234'},...overrides});
const factory = overrides => {
  const calls = {authorize:0,pin:0,inspect:0};
  const action = createDemoProtectionPreviewAction({
    enabled:()=>true,
    authorize:async()=>{calls.authorize++;return true;},
    verifyPin:async()=>{calls.pin++;return {ok:true};},
    host:()=>({inspect:async()=>{calls.inspect++;return {status:'NOT_FOUND',researchOnly:true,executionAllowed:false};}}),
    ...overrides,
  });
  return {action,calls};
};

test('HTTP methods other than POST are rejected before authorization and I/O',async()=>{
  for(const method of ['GET','PUT','DELETE','PATCH']){
    const x=factory();const r=await x.action(request({method}));
    assert.equal(r.status,405);assert.deepEqual(x.calls,{authorize:0,pin:0,inspect:0});
    assert.equal(r.body.executionAllowed,false);
  }
});

test('non-owner request is denied before credentials or host inspection',async()=>{
  const x=factory();const r=await x.action(request({admin:{role:'editor'}}));
  assert.equal(r.status,403);assert.deepEqual(x.calls,{authorize:0,pin:0,inspect:0});
});

test('untrusted option keys are rejected after authorization, before PIN and host',async()=>{
  for(const [key,value] of [['trailingEnabled',true],['mode','LIVE'],['bid','100'],['execute',true],['apiKey','bad']]){
    const x=factory();const r=await x.action(request({body:{...scope,pin:'1234',[key]:value}}));
    assert.equal(r.status,400);assert.deepEqual(x.calls,{authorize:1,pin:0,inspect:0});
  }
});

test('unknown and malformed account, reservation and symbol never reach host',async()=>{
  for(const changes of [{accountId:'unknown'},{reservationId:'shd_bad'},{symbol:'btcusdt'},{symbol:'ETHBTC'}]){
    const x=factory();const r=await x.action(request({body:{...scope,...changes,pin:'1234'}}));
    assert.equal(r.status,400);assert.deepEqual(x.calls,{authorize:1,pin:0,inspect:0});
  }
});

test('response never exposes injected credentials or arbitrary result fields',async()=>{
  const x=factory({host:()=>({inspect:async()=>({status:'NOT_FOUND',researchOnly:true,executionAllowed:false,credentials:'secret',accountId:scope.accountId})})});
  const r=await x.action(request());
  assert.deepEqual(r,{status:200,body:{status:'NOT_FOUND',researchOnly:true,executionAllowed:false}});
});
