import test from 'node:test';
import assert from 'node:assert/strict';
import {createPromotionDiagnosticsBuffer} from './promotionDiagnosticsBuffer.service.js';
import {diagnosticsSettings} from './promotionDiagnosticsConfig.service.js';
const event={source:'update_today',stage:'selection',code:'OK',reason:'ok',status:'success',traceId:'job1'};
test('trace overflow is reported while success counts remain complete',async()=>{let batch;const b=createPromotionDiagnosticsBuffer({writeBatch:async x=>{batch=x}});b.setSettings(diagnosticsSettings(true));for(let i=0;i<305;i++)b.record(event);await b.stop();assert.equal(batch.traces.length,300);assert.equal(batch.overflow,5);assert.equal(batch.counters[0].count,305);});
