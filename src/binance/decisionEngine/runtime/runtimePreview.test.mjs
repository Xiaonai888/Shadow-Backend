import test from 'node:test';
import assert from 'node:assert/strict';
import {runtimePreview} from './runtimePreview.mjs';
const input={accountId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',nowMs:300000,decision:{action:'RESEARCH_CANDIDATE',researchOnly:true,executionAllowed:false,symbol:'BTCUSDT',interval:'5m',candleCloseMs:299999,protectivePlan:{ok:true,researchOnly:true,executionAllowed:false,symbol:'BTCUSDT',interval:'5m'}}};
test('candidate remains blocked without durable protection',()=>{const r=runtimePreview(input);assert.equal(r.status,'PROTECTION_NOT_ARMED');assert.equal(r.executionAllowed,false);});
test('stale candle rejected',()=>assert.equal(runtimePreview({...input,nowMs:600000}).status,'STALE_CANDLE'));
test('scope mismatch rejected',()=>assert.equal(runtimePreview({...input,decision:{...input.decision,protectivePlan:{...input.decision.protectivePlan,symbol:'ETHUSDT'}}}).status,'PLAN_MISMATCH'));
test('missing decision rejected',()=>assert.equal(runtimePreview({}).status,'NO_CANDIDATE'));
