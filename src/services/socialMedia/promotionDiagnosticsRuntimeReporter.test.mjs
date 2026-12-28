import test from 'node:test';
import assert from 'node:assert/strict';
import {createRuntimeDiagnosticsReporter} from './promotionDiagnosticsRuntimeReporter.service.js';
test('disabled diagnostics does not record',()=>{assert.equal(createRuntimeDiagnosticsReporter({active:()=>false,record:()=>assert.fail()})('SOCIAL_RUNTIME_DISABLED'),false)});
test('runtime statuses are sanitized and unattributed',()=>{const events=[];const report=createRuntimeDiagnosticsReporter({active:()=>true,record:e=>events.push(e)});for(const c of ['SOCIAL_RUNTIME_READY','SOCIAL_SHARED_DISABLED','SOCIAL_SCHEDULER_SHARED_FAILED','secret token'])report(c);assert.deepEqual(events.map(e=>e.status),['success','disabled','failed','failed']);assert.equal(events[3].code,'SOCIAL_RUNTIME_UNKNOWN');assert.equal(events[2].stage,'shared_unattributed_scheduler');assert.ok(events.every(e=>!e.jobId))});
test('reporter fails open',()=>assert.equal(createRuntimeDiagnosticsReporter({active:()=>true,record:()=>{throw Error()}})('SOCIAL_RUNTIME_READY'),false));
