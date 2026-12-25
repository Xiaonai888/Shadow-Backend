import test from 'node:test'
import assert from 'node:assert/strict'
import { createAdminMediaScheduler } from '../src/services/adminMediaJobApi.service.js'
function fakeClock(){let seq=0;const tasks=new Map();return {
  tasks,schedule(fn,delay){const id=++seq;tasks.set(id,{fn,delay});return id},
  cancel(id){tasks.delete(id)},
  async run(){const [key,row]=tasks.entries().next().value;tasks.delete(key);await row.fn()},
  next(){return [...tasks.values()][0]?.delay},
}}
test('diagnostics are additive and preserve wake and drain scheduling',async()=>{
  const clock=fakeClock(),events=[],results=[false,true,false]
  const service=createAdminMediaScheduler({...clock,idleMs:60000,diagnostic:e=>events.push(e),tick:async()=>results.shift()})
  service.start();await clock.run();assert.equal(clock.next(),60000)
  service.wake();assert.equal(clock.next(),0)
  await clock.run();assert.equal(clock.next(),0)
  await clock.run();assert.equal(clock.next(),60000)
  service.stop();assert.equal(clock.tasks.size,0)
  assert.deepEqual(events,['start','tick','idle','wake','tick','worked','tick','idle','stop'])
})
test('a failing metric sink cannot alter payment work',async()=>{
  const c=fakeClock(),log=[]
  const s=createAdminMediaScheduler({...c,diagnostic:()=>{throw Error('diagnostic offline')},tick:async()=>{log.push('tick');return true}})
  s.start();await c.run();s.stop();assert.deepEqual(log,['tick'])
})
test('worker failure still uses existing retry interval',async()=>{
  const c=fakeClock(),events=[]
  const s=createAdminMediaScheduler({...c,idleMs:300000,diagnostic:e=>events.push(e),tick:async()=>{throw Error('offline')}})
  s.start();await c.run();assert.equal(c.next(),300000);assert.deepEqual(events,['start','tick','error']);s.stop()
})
