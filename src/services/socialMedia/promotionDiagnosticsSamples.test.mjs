import test from 'node:test';
import assert from 'node:assert/strict';
import {createPromotionDiagnosticsBuffer} from './promotionDiagnosticsBuffer.service.js';
import {diagnosticsSnapshot} from './promotionDiagnosticsSnapshot.service.js';
test('three distinct job samples survive batch and snapshot',async()=>{let batch;const b=createPromotionDiagnosticsBuffer({writeBatch:async v=>{batch=v}});b.setSettings({enabled:true,expiresAt:new Date(Date.now()+60000).toISOString()});for(const jobId of ['a','b','b','c','d'])b.record({source:'update_today',stage:'worker',code:'ERR',reason:'FAIL',status:'failed',jobId});await b.flush();await b.stop();const g=batch.groups[0];assert.equal(g.count,5);assert.deepEqual(g.samples.map(v=>v.jobId),['b','c','d']);const r=diagnosticsSnapshot({settings:{enabled:false},groups:[{key:g.key,occurrences:g.count,first_event:g.first,last_event:g.last,sample_events:g.samples}]});assert.equal(r.groups[0].samples.length,3);});
