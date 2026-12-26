import test from 'node:test';
import assert from 'node:assert/strict';
import {buildMarketVerificationReport as report} from './marketVerificationReport.mjs';
const evidence={researchOnly:true,executionAllowed:false,status:'PUBLIC_TESTNET_MARKET_VERIFIED',symbol:'BTCUSDT',interval:'1h',candles:50,requests:2,exchangeEventVerified:false};
test('offline pass does not imply public verification',()=>{assert.equal(report({offlinePassed:true}).publicStatus,'NOT_RUN');assert.equal(report({offlinePassed:true}).readyForMarketVerification,false);});
test('both checks required and execution always disabled',()=>{assert.equal(report({publicEvidence:evidence}).readyForMarketVerification,false);const r=report({offlinePassed:true,publicEvidence:evidence});assert.equal(r.readyForMarketVerification,true);assert.equal(r.executionAllowed,false);});
test('blocked and malformed evidence remain distinct',()=>{const blocked={researchOnly:true,executionAllowed:false,status:'PUBLIC_TESTNET_MARKET_CHECK_FAILED',reason:'HTTP_451_REGION_RESTRICTED',httpStatus:451,stage:'CANDLES',requests:1};assert.equal(report({offlinePassed:true,publicEvidence:blocked}).publicStatus,'BLOCKED');assert.equal(report({offlinePassed:true,publicEvidence:{}}).publicStatus,'FAILED');});
