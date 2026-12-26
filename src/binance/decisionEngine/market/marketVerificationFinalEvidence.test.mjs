import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyVerificationEvidence} from './marketVerificationEvidence.mjs';
const base={status:'PUBLIC_TESTNET_MARKET_VERIFIED',symbol:'BTCUSDT',interval:'1h',candles:50,requests:2,exchangeEventVerified:false,researchOnly:true,executionAllowed:false};
for(const [key,value] of Object.entries({symbol:'ETHUSDT',interval:'5m',candles:49,requests:3,exchangeEventVerified:true,researchOnly:false,executionAllowed:true})) test(`reject mismatched ${key}`,()=>{const r=classifyVerificationEvidence({...base,[key]:value});assert.equal(r.status,'FAILED');assert.equal(r.publicVerified,false);assert.equal(r.executionAllowed,false);});
const block={status:'PUBLIC_TESTNET_MARKET_CHECK_FAILED',reason:'HTTP_451_REGION_RESTRICTED',httpStatus:451,stage:'BOOK_QUOTE',requests:2,researchOnly:true,executionAllowed:false};
for(const [key,value] of Object.entries({httpStatus:403,reason:'NETWORK_ERROR',stage:'INITIALIZE',requests:1,executionAllowed:true})) test(`reject false block ${key}`,()=>assert.equal(classifyVerificationEvidence({...block,[key]:value}).status,'FAILED'));
