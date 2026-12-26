import test from 'node:test';
import assert from 'node:assert/strict';
import {executeVerification} from '../../../../scripts/binance-market-verification-cli.mjs';
test('malformed blocked evidence cannot pass CI',async()=>{for(const requests of [0,2,3]){const r=await executeVerification({offlineResult:'success',strict:'false',probe:()=>({status:'PUBLIC_TESTNET_MARKET_CHECK_FAILED',reason:'HTTP_451_REGION_RESTRICTED',httpStatus:451,stage:'CANDLES',requests,researchOnly:true,executionAllowed:false})});assert.equal(r.exitCode,1);}});
test('summary write failure is not swallowed',async()=>{await assert.rejects(executeVerification({offlineResult:'skipped',probe:()=>{},writeSummary:()=>{throw Error('disk');}}),/disk/);});
