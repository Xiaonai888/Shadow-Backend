import test from 'node:test'
import assert from 'node:assert/strict'
import { createAdminMediaScheduler } from '../src/services/adminMediaJobApi.service.js'

function schedulerClock(){
  let id=0;const timers=new Map()
  return {timers,schedule(fn,ms){timers.set(++id,{fn,ms});return id},cancel(key){timers.delete(key)},
    nextDelay(){return timers.values().next().value?.ms},
    async fire(){const entry=timers.entries().next().value;assert.ok(entry);timers.delete(entry[0]);await entry[1].fn()},
  }
}

test('restarting after sleep always performs immediate recovery check',async()=>{
  const clock=schedulerClock()
  let claims=0
  const scheduler=createAdminMediaScheduler({...clock,idleMs:120000,maxIdleMs:240000,
    tick:async()=>{claims++;return false}})
  scheduler.start()
  for(let i=0;i<3;i++)await clock.fire()
  assert.equal(clock.nextDelay(),240000)
  scheduler.stop();assert.equal(clock.timers.size,0)
  scheduler.start();assert.equal(clock.nextDelay(),0)
  await clock.fire();assert.equal(claims,4);assert.equal(clock.nextDelay(),120000)
  scheduler.stop()
})

test('wake during in-flight claim runs once more immediately without concurrency',async()=>{
  const clock=schedulerClock()
  let release,active=0,maxActive=0,attempts=0
  const scheduler=createAdminMediaScheduler({...clock,idleMs:120000,maxIdleMs:240000,
    tick:async()=>{attempts++;active++;maxActive=Math.max(maxActive,active)
      if(attempts===1)await new Promise(resolve=>{release=resolve})
      active--;return false}})
  scheduler.start()
  const pending=clock.fire()
  scheduler.wake();scheduler.wake()
  assert.equal(clock.timers.size,0)
  release();await pending
  assert.equal(clock.nextDelay(),0)
  await clock.fire()
  assert.equal(attempts,2)
  assert.equal(maxActive,1)
  assert.equal(clock.nextDelay(),120000)
  scheduler.stop()
})

test('cleanup independently reaches at most ten-minute idle, and drains immediately on work',async()=>{
  const clock=schedulerClock()
  let work=false
  const scheduler=createAdminMediaScheduler({...clock,idleMs:300000,maxIdleMs:600000,
    tick:async()=>work})
  scheduler.start()
  await clock.fire();await clock.fire();await clock.fire()
  assert.equal(clock.nextDelay(),600000)
  work=true
  await clock.fire()
  assert.equal(clock.nextDelay(),0)
  scheduler.stop()
})
