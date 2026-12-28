import test from 'node:test';
import assert from 'node:assert/strict';
import {createWorkerStageObserver} from './promotionDiagnosticsWorkerStages.service.js';
const job={source_topic:'update',post_kind:'update',shared_source_queue_id:'job-1',connection_id:'page-1',language:'km'};
test('stage events are scoped and sanitized',()=>{const events=[];const emit=createWorkerStageObserver({active:()=>true,record:e=>events.push(e)});emit(job,'worker_media','failed','secret token value');emit({...job,source_topic:'solo'},'worker_media','success');assert.equal(events.length,1);assert.equal(events[0].reason,'UNKNOWN');});
test('diagnostics failure cannot interrupt worker',()=>{const emit=createWorkerStageObserver({active:()=>true,record(){throw Error('offline')}});assert.doesNotThrow(()=>emit(job,'worker_media','success'));});
