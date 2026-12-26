import test from 'node:test';
import assert from 'node:assert/strict';
import {runMarketVerification} from './marketVerificationRunner.mjs';
const blocked={status:'PUBLIC_TESTNET_MARKET_CHECK_FAILED',reason:'HTTP_451_REGION_RESTRICTED',httpStatus:451,stage:'CANDLES',requests:1,researchOnly:true,executionAllowed:false};
for(const strict of [true,false]) test(`region block strict=${strict}`,async()=>{
 let calls=0; const report=await runMarketVerification({offlinePassed:true,requirePublic:strict,probe:async()=>{calls++;throw Object.assign(Error('blocked'),{diagnostics:blocked});}});
 assert.equal(calls,1);assert.equal(report.publicStatus,'BLOCKED');assert.equal(report.exitCode,strict?1:0);assert.equal(report.readyForMarketVerification,false);assert.equal(report.executionAllowed,false);
});
for(const value of [false,undefined,null,'true',1]) test(`offline gate ${String(value)}`,async()=>{
 let calls=0;const report=await runMarketVerification({offlinePassed:value,requirePublic:false,probe:async()=>{calls++;return blocked;}});assert.equal(calls,0);assert.equal(report.exitCode,1);assert.equal(report.publicStatus,'NOT_RUN');
});
