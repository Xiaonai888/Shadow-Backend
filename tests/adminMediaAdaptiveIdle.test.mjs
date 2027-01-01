import test from 'node:test'
import assert from 'node:assert/strict'
import { createAdminMediaScheduler } from '../src/services/adminMediaJobApi.service.js'

function fakeClock() {
  let sequence=0
  const tasks=new Map()
  return {
    tasks,
    schedule(fn,delay){ const id=++sequence;tasks.set(id,{fn,delay});return id },
    cancel(id){tasks.delete(id)},
    async run(){const item=tasks.entries().next().value;assert.ok(item,'scheduled callback');tasks.delete(item[0]);await item[1].fn()},
    delay(){return tasks.values().next().value?.delay},
  }
}

test('default scheduler cadence is unchanged unless backoff explicitly enabled',async()=>{
  const clock=fakeClock()
  const scheduler=createAdminMediaScheduler({...clock,idleMs:120000,tick:async()=>false})
  scheduler.start()
  for(let i=0;i<8;i++){await clock.run();assert.equal(clock.delay(),120000)}
  scheduler.stop()
})

test('three confirmed idle claims activate bounded four-minute cadence, never permanent sleep',async()=>{
  const clock=fakeClock(),signals=[]
  const scheduler=createAdminMediaScheduler({...clock,idleMs:120000,maxIdleMs:240000,backoffAfter:3,
    tick:async()=>false,diagnostic:e=>signals.push(e)})
  scheduler.start()
  assert.equal(clock.delay(),0)
  await clock.run();assert.equal(clock.delay(),120000)
  await clock.run();assert.equal(clock.delay(),120000)
  await clock.run();assert.equal(clock.delay(),240000)
  await clock.run();assert.equal(clock.delay(),240000)
  assert.equal(signals.filter(e=>e==='backoff').length,2)
  scheduler.stop()
  assert.equal(clock.tasks.size,0)
})

test('local enqueue wake restores immediate run and regular cadence',async()=>{
  const clock=fakeClock()
  const scheduler=createAdminMediaScheduler({...clock,idleMs:120000,maxIdleMs:240000,
    tick:async()=>false})
  scheduler.start()
  for(let i=0;i<3;i++)await clock.run()
  assert.equal(clock.delay(),240000)
  scheduler.wake();assert.equal(clock.delay(),0)
  await clock.run();assert.equal(clock.delay(),120000)
  scheduler.stop()
})

test('successful claim drains immediately and next idle recovery resets to baseline',async()=>{
  const clock=fakeClock(),outcomes=[false,false,false,true,false]
  const scheduler=createAdminMediaScheduler({...clock,idleMs:120000,maxIdleMs:240000,
    tick:async()=>outcomes.shift()})
  scheduler.start()
  for(let i=0;i<3;i++)await clock.run()
  assert.equal(clock.delay(),240000)
  await clock.run();assert.equal(clock.delay(),0)
  await clock.run();assert.equal(clock.delay(),120000)
  scheduler.stop()
})

test('errored tick retries on original interval and resets consecutive empty count',async()=>{
  const clock=fakeClock(),signals=[]
  let n=0
  const scheduler=createAdminMediaScheduler({...clock,idleMs:300000,maxIdleMs:600000,backoffAfter:2,
    tick:async()=>{if(++n===3)throw Error('provider offline');return false},diagnostic:e=>signals.push(e)})
  scheduler.start()
  await clock.run();assert.equal(clock.delay(),300000)
  await clock.run();assert.equal(clock.delay(),600000)
  await clock.run();assert.equal(clock.delay(),300000)
  await clock.run();assert.equal(clock.delay(),300000)
  assert.ok(signals.includes('error'))
  scheduler.stop()
})

test('disabled/config-skipped ticks do not count as empty claims or delay re-enablement',async()=>{
  const clock=fakeClock()
  const scheduler=createAdminMediaScheduler({...clock,idleMs:120000,maxIdleMs:240000,
    tick:async()=>null})
  scheduler.start()
  for(let i=0;i<8;i++){await clock.run();assert.equal(clock.delay(),120000)}
  scheduler.stop()
})

test('invalid backoff geometry is rejected before scheduling',()=>{
  for(const opts of [
    {idleMs:120000,maxIdleMs:60000},
    {idleMs:120000,maxIdleMs:60*60*1000+1},
    {idleMs:120000,maxIdleMs:240000,backoffAfter:1},
  ])assert.throws(()=>createAdminMediaScheduler({...opts,tick:async()=>false}),/Invalid worker scheduler/)
})
