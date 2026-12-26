import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyVerificationEvidence as classify} from './marketVerificationEvidence.mjs';
const safe={researchOnly:true,executionAllowed:false};
const blocked={...safe,status:'PUBLIC_TESTNET_MARKET_CHECK_FAILED',reason:'HTTP_451_REGION_RESTRICTED',httpStatus:451,stage:'CANDLES',requests:1};
const verified={...safe,status:'PUBLIC_TESTNET_MARKET_VERIFIED',symbol:'BTCUSDT',interval:'1h',candles:50,requests:2,exchangeEventVerified:false};
test('valid probe evidence is verified but never execution authority',()=>{assert.equal(classify(verified).status,'VERIFIED');assert.equal(classify(verified).executionAllowed,false);});
test('451 on either expected request is blocked, never verified',()=>{for(const v of [blocked,{...blocked,stage:'BOOK_QUOTE',requests:2}]){assert.equal(classify(v).status,'BLOCKED');assert.equal(classify(v).publicVerified,false);}});
test('inconsistent or incomplete evidence fails closed',()=>{for(const v of [null,{}, {...blocked,httpStatus:403},{...blocked,requests:2},{...blocked,executionAllowed:true},{...verified,candles:49},{...verified,exchangeEventVerified:true}])assert.equal(classify(v).status,'FAILED');});
