import test from 'node:test';import assert from 'node:assert/strict';
import {createResearchScopeCache} from './researchScopeCache.mjs';
import {normalizeResearchBatchScope} from './researchBatchScope.mjs';
import {sanitizeResearchBatchReport} from './researchBatchReport.mjs';
const scope={symbols:['BTCUSDT'],interval:'5m',controls:{mode:'SPOT_DEMO',manualStop:false,entriesPaused:false,pendingOrder:false,accountSwitchPending:false},marketConfig:{},strategyConfig:{}};
test('scope bounded and copied',()=>{const s=normalizeResearchBatchScope(scope);s.symbols.push('ETHUSDT');assert.equal(scope.symbols.length,1);assert.throws(()=>normalizeResearchBatchScope({...scope,symbols:Array.from({length:11},(_,i)=>`COIN${i}USDT`)}));});
test('stop blocks scope',()=>{assert.throws(()=>normalizeResearchBatchScope({...scope,controls:{...scope.controls,manualStop:true}}));});
test('cache expires and rejects clock regression',()=>{let now=100;const c=createResearchScopeCache({clock:()=>now});c.put(scope);c.get().symbols.pop();assert.equal(c.get().symbols.length,1);now=5100;assert.equal(c.get(),null);c.put(scope);now--;assert.equal(c.get(),null);});
test('report strips fields and denies executable rows',()=>{const item={symbol:'BTCUSDT',status:'WAIT',researchOnly:true,executionAllowed:false,secret:'hidden'};const r={status:'RESEARCH_REPORT_READY',researchOnly:true,executionAllowed:false,items:[item],returned:1,scanned:1,omitted:0};assert.equal(sanitizeResearchBatchReport(r).items[0].secret,undefined);assert.equal(sanitizeResearchBatchReport({...r,items:[{...item,executionAllowed:true}]}).status,'INVALID_REPORT');});
