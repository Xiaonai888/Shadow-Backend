import test from 'node:test'
import assert from 'node:assert/strict'
import {createAdminAutoPostPoller} from '../src/services/adminAutoPost/polling.service.js'
import {createAdminAutoPostWorker} from '../src/services/adminAutoPost/worker.service.js'
function fake(tick){
  const timers=new Map();let id=0
  const p=createAdminAutoPostPoller({tick,schedule:(fn,delay)=>{const key=++id;timers.set(key,{fn,delay});return key},cancel:key=>timers.delete(key)})
  const delay=()=>{assert.equal(timers.size,1);return [...timers.values()][0].delay}
  const run=()=>{assert.equal(timers.size,1);const [key,item]=[...timers][0];timers.delete(key);return item.fn()}
  return {p,timers,delay,run}
}
test('idle intervals capped at 180s, active jobs continue at 1s',async()=>{
  let more=false
  const f=fake(async()=>more)

  f.p.start()
  assert.equal(f.delay(),0)

  for(const expected of [
    30000,60000,90000,
    120000,150000,180000,180000
  ]){
    await f.run()
    assert.equal(f.delay(),expected)
  }

  more=true
  await f.run()
  assert.equal(f.delay(),1000)

  more=false
  await f.run()
  assert.equal(f.delay(),30000)

  f.p.stop()
  assert.equal(f.timers.size,0)
})
test('wake interrupts idle immediately without duplicate timers',async()=>{const f=fake(async()=>false);assert.equal(f.p.wake(),false);f.p.start();await f.run();f.p.wake();f.p.wake();assert.equal(f.delay(),0);f.p.stop()})
test('wake during active tick is retained',async()=>{let release;const f=fake(()=>new Promise(r=>release=r));f.p.start();const pending=f.run();f.p.wake();assert.equal(f.timers.size,0);release(false);await pending;assert.equal(f.delay(),0);f.p.stop()})
test('stop during active tick prevents rearming',async()=>{let release;const f=fake(()=>new Promise(r=>release=r));f.p.start();const pending=f.run();f.p.stop();release(true);await pending;assert.equal(f.timers.size,0)})
test('restart during old tick schedules once after completion',async()=>{let release;const f=fake(()=>new Promise(r=>release=r));f.p.start();const pending=f.run();f.p.stop();f.p.start();assert.equal(f.timers.size,0);release(false);await pending;assert.equal(f.delay(),0);f.p.stop()})
test('failed tick keeps poller alive',async()=>{const f=fake(async()=>{throw Error('db')});f.p.start();await f.run();assert.equal(f.delay(),30000);f.p.stop()})
function worker({expire=async()=>0,claim=async()=>null,publish=async()=> 'id',finish=async()=>{},enabled=()=>true}={}){
  let now=0;const calls=[]
  const w=createAdminAutoPostWorker({store:{expireClaims:async()=>{calls.push('expire');return expire()},claim:async()=>{calls.push('claim');return claim()},finish:async(...a)=>{calls.push(['finish',a[1]]);return finish(...a)}},credentials:async()=>({}),publish:async(...a)=>{calls.push('send');return publish(...a)},enabled,clock:()=>now,onError:c=>calls.push(c)})
  return {w,calls,at:n=>{now=n}}
}
test('empty expiry sweep cached for 120s but claims continue',async()=>{const f=worker();for(const now of [0,30000,90000,120000]){f.at(now);await f.w.tick()}assert.deepEqual(f.calls,['expire','claim','claim','claim','expire','claim'])})
test('nonempty expiry sweep retried immediately',async()=>{const f=worker({expire:async()=>20});await f.w.tick();await f.w.tick();assert.deepEqual(f.calls,['expire','claim','expire','claim'])})
test('failed expiry not cached and never claims on failure',async()=>{let fails=true;const f=worker({expire:async()=>{if(fails)throw Error('db');return 0}});await f.w.tick();fails=false;await f.w.tick();assert.deepEqual(f.calls,['expire','AAP_WORKER_FAILED','expire','claim'])})
test('clock reversal forces a fresh sweep',async()=>{const f=worker();f.at(100000);await f.w.tick();f.at(1000);await f.w.tick();assert.deepEqual(f.calls,['expire','claim','expire','claim'])})
test('disabled worker performs no database calls',async()=>{const f=worker({enabled:()=>false});assert.equal(await f.w.tick(),false);assert.deepEqual(f.calls,[])})
test('claim still precedes publish; ambiguous outcome stays unknown',async()=>{let used=false;const f=worker({claim:async()=>{if(used)return null;used=true;return {id:'job'}},publish:async()=>{throw Error('network')}});await f.w.tick();await f.w.tick();assert.deepEqual(f.calls,['expire','claim','send',['finish',{outcome:'unknown',errorCode:'AAP_SEND_UNCONFIRMED'}],'claim'])})
test('finish failure does not resend job',async()=>{let used=false;const f=worker({claim:async()=>{if(used)return null;used=true;return {id:'job'}},finish:async()=>{throw Error('db')}});await f.w.tick();await f.w.tick();assert.equal(f.calls.filter(x=>x==='send').length,1);assert.ok(f.calls.includes('AAP_FINISH_FAILED'))})
