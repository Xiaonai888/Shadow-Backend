import test from 'node:test';import assert from 'node:assert/strict';import {summarizeGrowthHealth as summarize} from './growthHealthSummary.js';
test('no execution is not success',()=>assert.equal(summarize(null).status,'unverified'));
test('partial and failed subsystems visible',()=>assert.deepEqual(summarize({last_result:{status:'partial',ai:'failed',storage_cleanup:'busy'}}).issues,['partial_report','ai_failed','storage_cleanup_busy']));
test('observed report with disabled optional features',()=>assert.equal(summarize({last_result:{status:'observed',ai:'disabled'}}).status,'observed'));
test('duplicate claim is not proof of completion',()=>assert.equal(summarize({last_result:{status:'already_claimed'}}).status,'unverified'));
