import test from 'node:test'
import assert from 'node:assert/strict'
import {createPromotionScheduler} from '../src/services/telegramPromotion/scheduler.service.js'

const NOW=Date.parse('2026-12-12T15:00:00+07:00')
const iso=t=>new Date(t).toISOString()
function fixture({languages=['km'],lookup=()=>null}={}){
  let now=NOW,slotState='idle',restored={more:false,added:0}
  const settings=languages.map(language=>({language,enabled:true,channel_id:'-100123',enabled_at:iso(NOW-86400000)}))
  const checks=[],edits=[],health=[]
  const states=new Map(languages.map(l=>[l,{}]))
  const v2={supports:()=>true,
    reliability:{run:async()=>({state:slotState,nextAt:now+600000})},
    recovery:{due:async l=>({...states.get(l)}),step:async()=>restored},
    prepare:async({settings:s})=>{states.set(s.language,{});return {queued:1,skipped:0}},
    worker:{run:async s=>{states.set(s.language,{});return {state:'sent'}}},
    updateQueue:{nextEditDue:async l=>{checks.push(l);return lookup(l,now)}},
    editWorker:{run:async s=>{edits.push(s.language);return {state:'sent'}}},nextSlot:()=>Infinity}
  const scheduler=createPromotionScheduler({queue:{settings:async()=>settings},source:{},candidates:{},worker:{},recovery:{},enabled:()=>true,token:()=> '123:abc',clock:()=>now,v2,monitor:{heartbeat:async(l,ok)=>health.push([l,ok])}})
  return {scheduler,settings,checks,edits,health,states,advance:ms=>{now+=ms},setSlot:s=>{slotState=s},setRestored:r=>{restored=r}}
}
test('empty lookups are reused per language for at most 180 seconds',async()=>{
  const f=fixture({languages:['km','en']})
  assert.equal(await f.scheduler.tick(),600000)
  f.advance(5000);assert.equal(await f.scheduler.tick(),175000)
  assert.deepEqual(f.checks,['km','en'])
  f.advance(175000);await f.scheduler.tick();assert.deepEqual(f.checks,['km','en','km','en'])
})
test('settings changes invalidate only the corresponding language',async()=>{
  const f=fixture({languages:['km','en']});await f.scheduler.tick();f.advance(5000)
  f.settings[0].channel_id='-100456';await f.scheduler.tick();assert.deepEqual(f.checks,['km','en','km'])
})
test('a known edit deadline is never cached as empty and due work runs',async()=>{
  const f=fixture({lookup:()=>iso(NOW+5000)})
  assert.equal(await f.scheduler.tick(),5000);f.advance(5000);await f.scheduler.tick();assert.deepEqual(f.edits,['km'])
})
test('lookup failures remain visible and are not cached',async()=>{
  const f=fixture({lookup:()=>{throw Error('database unavailable')}})
  assert.equal(await f.scheduler.tick(),60000);f.advance(5000);await f.scheduler.tick()
  assert.deepEqual(f.checks,['km','km']);assert.deepEqual(f.health,[['km',false],['km',false]])
})
test('new update preparation bypasses an earlier empty lookup',async()=>{
  const f=fixture();await f.scheduler.tick();f.advance(5000)
  f.states.set('km',{event_due_at:iso(NOW)});await f.scheduler.tick();assert.deepEqual(f.checks,['km','km'])
})
test('explicit wake invalidates empty lookup cache',async()=>{
  const f=fixture();await f.scheduler.tick();f.advance(5000);f.scheduler.start()
  try{assert.equal(f.scheduler.wake(),true);await f.scheduler.tick();assert.deepEqual(f.checks,['km','km'])}finally{f.scheduler.stop()}
})
