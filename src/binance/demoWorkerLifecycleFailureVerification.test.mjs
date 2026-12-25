import test from 'node:test';import assert from 'node:assert/strict';
import {fixture} from './demoWorkerLifecycleVerificationFixture.mjs';
test('denied startup closes runtime without signal listeners',async()=>{const f=fixture({startResult:false});await assert.rejects(f.launch(),/WORKER_START_FAILED/);assert.equal(f.calls.filter(x=>x==='close').length,1);assert.equal(f.signals.listenerCount('SIGTERM'),0);});
test('shutdown failure is surfaced and does not retry close',async()=>{const f=fixture({closeError:true});const r=await f.launch();await assert.rejects(r.close());await assert.rejects(r.close());assert.equal(f.calls.filter(x=>x==='close').length,1);assert.equal(f.signals.listenerCount('SIGINT'),0);});
