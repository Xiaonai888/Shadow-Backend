import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoWorkerScheduleLifecycle} from './demoWorkerScheduleLifecycle.mjs';

function harness(dispatch, overrides={}) {
  let tick, clearCount=0;
  const errors=[];
  const worker=createDemoWorkerScheduleLifecycle({
    dispatch, setTimer:f=>{tick=f;return {unref(){}};},
    clearTimer:()=>{clearCount++;}, onFailure:code=>errors.push(code),...overrides
  });
  return {worker, errors, get tick(){return tick;}, get clearCount(){return clearCount;}};
}
const drain=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};

test('research worker reports successful dispatch without new network work', async()=>{
  let count=0;const h=harness(async()=>{count++;return 'COMPLETE';});
  assert.equal(h.worker.start(),true);h.tick();await drain();
  assert.equal(count,1);assert.equal(h.worker.diagnostics().lastOutcome,'COMPLETE');
  assert.equal(h.worker.diagnostics().failedTicks,0);
  assert.equal(h.worker.diagnostics().executionAllowed,false);
  await h.worker.stop();assert.equal(h.clearCount,1);
});

test('failed and blocked dispatch outcomes are not silently hidden',async()=>{
  let outcome='NOT_COMPLETED';const h=harness(async()=>outcome);
  h.worker.start();h.tick();await drain();
  outcome='BLOCKED';h.tick();await drain();
  assert.deepEqual(h.errors,['NOT_COMPLETED','BLOCKED']);
  assert.equal(h.worker.diagnostics().failedTicks,2);
  await h.worker.stop();
});

test('thrown provider secret is sanitized in diagnostics and callback',async()=>{
  const h=harness(async()=>{throw Error('PRIVATE_KEY_DO_NOT_LEAK');});
  h.worker.start();h.tick();await drain();
  assert.deepEqual(h.errors,['DISPATCH_FAILED']);
  assert.equal(JSON.stringify(h.worker.diagnostics()).includes('PRIVATE_KEY'),false);
  await h.worker.stop();
});

test('invalid dispatch result fails closed and monitoring exception is contained',async()=>{
  const h=harness(async()=>({apiKey:'SECRET'}),{onFailure:()=>{throw Error('monitor');}});
  h.worker.start();h.tick();await drain();
  assert.equal(h.worker.diagnostics().lastOutcome,'INVALID_DISPATCH_RESULT');
  await h.worker.stop();
});

test('stop cancels pending callbacks and blocks stale microtasks',async()=>{
  let calls=0;const h=harness(()=>{calls++;return 'COMPLETE';});
  h.worker.start();const callback=h.tick;callback();
  await h.worker.stop();callback();await drain();
  assert.equal(calls,0);assert.equal(h.worker.status().running,false);
});

test('in-flight dispatch is drained once without concurrent request',async()=>{
  let release,calls=0;
  const h=harness(()=>{calls++;return new Promise(resolve=>{release=resolve;});});
  h.worker.start();h.tick();h.tick();await drain();
  assert.equal(calls,1);const stopping=h.worker.stop();release('COMPLETE');
  await stopping;assert.equal(h.worker.status().inFlight,false);
});

test('timer installation failure stays disabled and visible',async()=>{
  const h=harness(()=>assert.fail(),{setTimer:()=>{throw Error('private');}});
  assert.equal(h.worker.start(),false);
  assert.equal(h.worker.status().running,false);
  assert.deepEqual(h.errors,['TIMER_START_FAILED']);
});
