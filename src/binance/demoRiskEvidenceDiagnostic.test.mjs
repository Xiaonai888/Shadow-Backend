import test from 'node:test';import assert from 'node:assert/strict';import {diagnoseRiskEvidence} from './demoRiskEvidenceDiagnostic.mjs';
const intent={accountId:'a',symbol:'BTCUSDT'};const batch={accountId:'a',at:1000,positions:[{symbol:'BTCUSDT',base_asset:'BTC',quote_asset:'USDT',quantity:'2',cost_quote:'10'}],quotes:[{symbol:'BTCUSDT',upperPrice:'6',observedAt:1000}]};
test('valuation never authorizes',()=>{const r=diagnoseRiskEvidence(intent,batch,1000);assert.equal(r.portfolioQuote,'12.000000000000000000');assert.equal(r.executionAllowed,false);assert.equal(r.complete,false);});
test('missing quote',()=>assert.equal(diagnoseRiskEvidence(intent,{...batch,quotes:[]},1000).status,'EVIDENCE_REJECTED'));
test('stale evidence',()=>assert.equal(diagnoseRiskEvidence(intent,batch,16001).status,'EVIDENCE_REJECTED'));
test('wrong account',()=>assert.equal(diagnoseRiskEvidence(intent,{...batch,accountId:'b'},1000).status,'EVIDENCE_REJECTED'));
test('duplicate quote',()=>assert.equal(diagnoseRiskEvidence(intent,{...batch,quotes:[...batch.quotes,...batch.quotes]},1000).status,'EVIDENCE_REJECTED'));
