import test from 'node:test';
import assert from 'node:assert/strict';
import {runMarketVerification} from './marketVerificationRunner.mjs';
const blocked={status:'PUBLIC_TESTNET_MARKET_CHECK_FAILED',reason:'HTTP_451_REGION_RESTRICTED',httpStatus:451,stage:'CANDLES',requests:1,researchOnly:true,executionAllowed:false};
const verified={status:'PUBLIC_TESTNET_MARKET_VERIFIED',symbol:'BTCUSDT',interval:'1h',candles:50,requests:2,researchOnly:true,executionAllowed:false,exchangeEventVerified:false};
test('offline gate prevents probe',async()=>{const r=await runMarketVerification({probe:()=>assert.fail('called')});assert.equal(r.exitCode,1);assert.equal(r.publicStatus,'NOT_RUN');});
test('verified probe passes once',async()=>{let calls=0;const r=await runMarketVerification({offlinePassed:true,probe:()=>{calls++;return verified;}});assert.equal(calls,1);assert.equal(r.exitCode,0);assert.equal(r.executionAllowed,false);});
test('blocked optional versus required',async()=>{for(const requirePublic of [true,false]){const r=await runMarketVerification({offlinePassed:true,requirePublic,probe:()=>{throw Object.assign(Error(),{diagnostics:blocked});}});assert.equal(r.exitCode,requirePublic?1:0);assert.equal(r.publicStatus,'BLOCKED');assert.equal(r.readyForMarketVerification,false);}});
test('unknown and malformed errors always fail',async()=>{for(const probe of [()=>{throw Error('network');},()=>null,()=>({...blocked,requests:2})]){const r=await runMarketVerification({offlinePassed:true,requirePublic:false,probe});assert.equal(r.exitCode,1);}});
