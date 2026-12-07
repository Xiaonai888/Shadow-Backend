import test from 'node:test'
import assert from 'node:assert/strict'
import {createPromotionScheduler} from '../src/services/telegramPromotion/scheduler.service.js'

const NOW=Date.parse('2026-12-07T15:00:00+07:00')
const iso=t=>new Date(t).toISOString()
function fixture({prepare,settingsList=[{language:'km',enabled:true,channel_id:'-100123',enabled_at:iso(NOW-86400000)}],state,restored={more:false,added:0}}={}){
  let now=NOW
  const calls=[],health=[]
  const states=new Map(settingsList.map(s=>[s.language,{event_due_at:iso(NOW-1000),...state}]))
  const v2={
    supports:()=>true,
    reliability:{run:async()=>({state:'idle',nextAt:now+600000})},
    recovery:{due:async l=>({...states.get(l)}),step:async()=>restored},
    prepare:async({settings})=>{calls.push(['prepare',settings.language]);return prepare?prepare(settings,states):{queued:0,skipped:0,retry:0}},
    worker:{run:async s=>{calls.push(['send',s.language]);states.get(s.language).queue_due_at=null;return {state:'sent'}}},
    updateQueue:{nextEditDue:async()=>null},editWorker:{run:async()=>({state:'idle'})},nextSlot:()=>Infinity,
  }
  const scheduler=createPromotionScheduler({queue:{settings:async()=>settingsList},source:{},candidates:{},worker:{},recovery:{},enabled:()=>true,token:()=> '123:abc',clock:()=>now,v2,monitor:{heartbeat:async(l,ok)=>health.push([l,ok])}})
  return {scheduler,calls,health,states,settingsList,advance:ms=>{now+=ms}}
}
const prepares=f=>f.calls.filter(x=>x[0]==='prepare')
test('failed preparation cannot override its retry with a five-second loop',async()=>{
  const f=fixture({prepare:()=>{throw Error('timeout')}})
  assert.equal(await f.scheduler.tick(),60000)
  f.advance(5000);assert.equal(await f.scheduler.tick(),55000)
  assert.equal(prepares(f).length,1);assert.deepEqual(f.health,[['km',false],['km',false]])
  f.advance(55000);assert.equal(await f.scheduler.tick(),60000);assert.equal(prepares(f).length,2)
})
test('zero progress also gets bounded cooldown',async()=>{
  const f=fixture();assert.equal(await f.scheduler.tick(),60000);f.advance(1000);assert.equal(await f.scheduler.tick(),59000);assert.equal(prepares(f).length,1);assert.equal(f.health.at(-1)[1],true)
})
test('retry count without progress keeps failure visible',async()=>{
  const f=fixture({prepare:()=>({queued:0,skipped:0,retry:2})});assert.equal(await f.scheduler.tick(),60000);assert.equal(f.health.at(-1)[1],false)
})
test('actual progress retains fast backlog continuation',async()=>{
  const f=fixture({prepare:()=>({queued:3,skipped:0,retry:1})});assert.equal(await f.scheduler.tick(),5000);f.advance(5000);await f.scheduler.tick();assert.equal(prepares(f).length,2)
})
test('changed event deadline bypasses stale cooldown',async()=>{
  const f=fixture();await f.scheduler.tick();f.advance(1000);f.states.get('km').event_due_at=iso(NOW-2000);await f.scheduler.tick();assert.equal(prepares(f).length,2)
})
test('changed channel bypasses stale cooldown',async()=>{
  const f=fixture();await f.scheduler.tick();f.advance(1000);f.settingsList[0].channel_id='-100789';await f.scheduler.tick();assert.equal(prepares(f).length,2)
})
test('due scheduled send proceeds while preparation cools down',async()=>{
  const f=fixture({prepare:()=>{throw Error('timeout')}});await f.scheduler.tick();f.advance(5000);Object.assign(f.states.get('km'),{queue_due_at:iso(NOW),scheduled_ready:true});await f.scheduler.tick();assert.deepEqual(f.calls,[['prepare','km'],['send','km']])
})
test('one language cooldown never blocks another language',async()=>{
  const f=fixture({settingsList:['km','en'].map((language,i)=>({language,enabled:true,channel_id:'-100'+(i+1),enabled_at:iso(NOW-86400000)})),prepare:s=>s.language==='km'?{queued:0,skipped:0,retry:1}:{queued:1,skipped:0,retry:0}})
  assert.equal(await f.scheduler.tick(),5000);f.advance(5000);await f.scheduler.tick();assert.deepEqual(prepares(f),[['prepare','km'],['prepare','en'],['prepare','en']])
})
test('successful recovery with more work still wakes rapidly',async()=>{
  const f=fixture({restored:{more:true,added:1}});assert.equal(await f.scheduler.tick(),5000);f.advance(5000);await f.scheduler.tick();assert.equal(prepares(f).length,1)
})
test('cleared event releases the cooldown for future work',async()=>{
  const f=fixture();await f.scheduler.tick();f.advance(1000);f.states.get('km').event_due_at=null;await f.scheduler.tick();f.advance(1000);f.states.get('km').event_due_at=iso(NOW-1000);await f.scheduler.tick();assert.equal(prepares(f).length,2)
})
