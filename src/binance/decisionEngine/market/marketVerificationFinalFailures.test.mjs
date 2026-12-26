import test from 'node:test';
import assert from 'node:assert/strict';
import {runMarketVerification} from './marketVerificationRunner.mjs';
for(const [status,reason] of [[403,'HTTP_403_ACCESS_DENIED'],[429,'RATE_LIMITED'],[500,'UPSTREAM_ERROR'],[null,'NETWORK_ERROR']]) test(`non-region failure ${reason}`,async()=>{let calls=0;const r=await runMarketVerification({offlinePassed:true,requirePublic:false,probe:async()=>{calls++;throw Object.assign(Error(reason),{diagnostics:{status:'PUBLIC_TESTNET_MARKET_CHECK_FAILED',reason,httpStatus:status,stage:'CANDLES',requests:1,researchOnly:true,executionAllowed:false}});}});assert.equal(calls,1);assert.equal(r.exitCode,1);assert.equal(r.publicStatus,'FAILED');assert.equal(r.readyForMarketVerification,false);});
