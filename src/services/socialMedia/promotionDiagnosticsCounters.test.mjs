import test from 'node:test';
import assert from 'node:assert/strict';
import {createPromotionDiagnosticsBuffer} from './promotionDiagnosticsBuffer.service.js';
import {diagnosticsSettings} from './promotionDiagnosticsConfig.service.js';
import {diagnosticsSnapshot} from './promotionDiagnosticsSnapshot.service.js';
test('success only batch flushes without consuming error slots',async()=>{let batch;const b=createPromotionDiagnosticsBuffer({writeBatch:async x=>{batch=x}});b.setSettings(diagnosticsSettings(true));for(let i=0;i<110;i++)b.record({source:'update_today',stage:'selection',code:'OK',reason:'ok',status:'success',traceId:'job1'});await b.stop();assert.equal(batch.groups.length,0);assert.equal(batch.counters[0].count,110);assert.equal(batch.traces.length,110);});
test('snapshot uses separate counters',()=>{const x=diagnosticsSnapshot({settings:{enabled:false},groups:[],counters:[{stage:'selection',status:'success',count:110}],traces:[]});assert.equal(x.stages[0].count,110);assert.equal(x.groups.length,0);});
