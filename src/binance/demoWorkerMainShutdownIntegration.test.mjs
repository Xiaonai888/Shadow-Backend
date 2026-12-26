import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {runDemoDatabaseWorkerCli} from './demoDatabaseWorkerMain.mjs';

function fixture({status='RUNNING',closeError=false,timerError=false}={}){
  const signals=new EventEmitter();let closed=0,cleared=0,timers=0;
  const failures=[];
  const launch=()=>runDemoDatabaseWorkerCli({
    runMain:async()=>({status,executionAllowed:false,close:async()=>{
      closed++;if(closeError)throw Error('SECRET_CREDENTIALS');
    }}),signals,
    setKeepAlive:()=>{timers++;if(timerError)throw Error('TIMER_SECRET');return {tag:'keepalive'};},
    clearKeepAlive:()=>{cleared++;},onFailure:code=>failures.push(code)
  });
  return {signals,failures,launch,get closed(){return closed;},get cleared(){return cleared;},get timers(){return timers;}};
}

test('disabled process never creates a keepalive or signal handlers',async()=>{
  const f=fixture({status:'DISABLED'});const r=await f.launch();
  assert.equal(r.status,'DISABLED');assert.equal(f.timers,0);
  assert.equal(f.signals.listenerCount('SIGTERM'),0);
});

test('enabled dedicated CLI owns exactly one OS signal handler per signal',async()=>{
  const f=fixture();const r=await f.launch();
  assert.equal(r.executionAllowed,false);assert.equal(f.signals.listenerCount('SIGTERM'),1);
  assert.equal(f.signals.listenerCount('SIGINT'),1);
  f.signals.emit('SIGTERM');f.signals.emit('SIGINT');await r.close();
  assert.equal(f.closed,1);assert.equal(f.cleared,1);
  assert.equal(f.signals.listenerCount('SIGTERM'),0);
  assert.equal(f.signals.listenerCount('SIGINT'),0);
});

test('explicit concurrent close calls drain once',async()=>{
  const f=fixture();const r=await f.launch();
  await Promise.all([r.close(),r.close()]);
  assert.equal(f.closed,1);assert.equal(f.cleared,1);
});

test('close errors surface a stable code without leaking secrets',async()=>{
  const f=fixture({closeError:true});const r=await f.launch();
  await assert.rejects(r.close(),/WORKER_CLOSE_FAILED/);
  assert.deepEqual(f.failures,['WORKER_CLOSE_FAILED']);
  assert.equal(JSON.stringify(f.failures).includes('SECRET'),false);
  await assert.rejects(r.close(),/WORKER_CLOSE_FAILED/);
  assert.equal(f.closed,1);
});

test('signal-triggered close rejection is contained, not unhandled',async()=>{
  const f=fixture({closeError:true});const r=await f.launch();
  f.signals.emit('SIGINT');await assert.rejects(r.close(),/WORKER_CLOSE_FAILED/);
  assert.equal(f.signals.listenerCount('SIGINT'),0);
});

test('failed keepalive installation closes worker and fails startup',async()=>{
  const f=fixture({timerError:true});
  await assert.rejects(f.launch(),/WORKER_SUPERVISION_FAILED/);
  assert.equal(f.closed,1);
  assert.deepEqual(f.failures,['WORKER_SUPERVISION_FAILED']);
  assert.equal(f.signals.listenerCount('SIGTERM'),0);
});

test('unsafe enabled result cannot be supervised',async()=>{
  let closed=0;
  await assert.rejects(runDemoDatabaseWorkerCli({
    runMain:async()=>({status:'RUNNING',executionAllowed:true,close:async()=>{closed++;}}),
    signals:new EventEmitter(),setKeepAlive:()=>assert.fail()
  }),/UNSAFE_WORKER_RESULT/);
  assert.equal(closed,1);
});
