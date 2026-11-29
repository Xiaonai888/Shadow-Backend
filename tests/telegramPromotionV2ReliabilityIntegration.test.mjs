import test from 'node:test'
import assert from 'node:assert/strict'
import {createPromotionScheduler} from '../src/services/telegramPromotion/scheduler.service.js'
import {createPromotionIntegrationV2} from '../src/services/telegramPromotion/integrationV2.service.js'

const at=t=>Date.parse(`2026-11-29T${t}:00+07:00`)
const settings={language:'km',enabled:true,channel_id:'-100123',enabled_at:'2026-11-26T00:00:00+07:00'}
function fixture({start='21:00',slotState='idle',slotError=false,recoveryError=false,completionError=false,alertError=false,states=[{}],restored={more:false,added:0},editAt=null,enabled=true,language='km'}={}){
  let now=at(start),i=0
  const calls=[]
  const due=async()=>{calls.push('due');return states[Math.min(i++,states.length-1)]}
  const v2={supports:l=>['km','en'].includes(l),recovery:{step:async()=>{calls.push('recover');if(recoveryError)throw Error('recover timeout');return restored},due},reliability:{run:async()=>{calls.push('slot');if(slotError)throw Error('slot timeout');return {state:slotState,nextAt:now+300000}}},slotAlert:{pulse:async()=>{calls.push('alert');return {state:alertError?'error':'idle'}}},worker:{run:async()=>{calls.push('send');return {state:'sent'}}},prepare:async()=>{calls.push('prepare')},completion:{run:async()=>{calls.push('completion');if(completionError)throw Error('completion timeout');return {queued:0}}},updateQueue:{nextEditDue:async()=>{calls.push('editDue');return editAt}},editWorker:{run:async()=>{calls.push('edit');return {state:'edited'}}},nextSlot:()=>Infinity,slots:()=>{throw Error('legacy slot must not execute')},optional:{enqueue:async()=>{throw Error('legacy optional must not execute')}}}
  const scheduler=createPromotionScheduler({queue:{settings:async()=>[{...settings,language}]},source:{},candidates:{enqueue:async()=>null},worker:{run:async()=>({state:'idle'})},recovery:{step:async()=>({more:false}),due:async()=>({})},enabled:()=>enabled,token:()=> '123:abc',clock:()=>now,v2,monitor:{heartbeat:async(l,ok)=>calls.push(`heartbeat:${ok}`)}})
  return {scheduler,calls,time:t=>{now=at(t)}}
}
const iso=t=>new Date(at(t)).toISOString()
test('priority promotion sends before update recovery and prepare',async()=>{
  const f=fixture({states:[{scheduled_ready:true,queue_due_at:iso('21:00'),event_due_at:iso('21:00')},{event_due_at:iso('21:00')},{}]})
  await f.scheduler.tick()
  assert.ok(f.calls.indexOf('slot')<f.calls.indexOf('send'))
  assert.ok(f.calls.indexOf('send')<f.calls.indexOf('recover'))
  assert.ok(f.calls.includes('prepare'))
  assert.equal(f.calls.filter(x=>x==='send').length,1)
})
test('slot timeout does not prevent update send',async()=>{
  const f=fixture({slotError:true,states:[{queue_due_at:iso('21:00'),update_ready:true},{}]})
  await f.scheduler.tick();assert.ok(f.calls.includes('send'));assert.ok(f.calls.includes('heartbeat:false'))
})
test('update reconciliation timeout does not prevent scheduled work or completion',async()=>{
  const f=fixture({recoveryError:true,states:[{scheduled_ready:true,queue_due_at:iso('21:00')},{}]})
  await f.scheduler.tick();assert.ok(f.calls.includes('send'));assert.ok(f.calls.includes('completion'));assert.ok(f.calls.includes('heartbeat:false'))
})
test('completion error does not prevent update queue processing',async()=>{
  const f=fixture({completionError:true,states:[{queue_due_at:iso('21:00'),update_ready:true},{}]})
  await f.scheduler.tick();assert.ok(f.calls.includes('send'));assert.ok(f.calls.includes('heartbeat:false'))
})
test('recovered events are prepared immediately',async()=>{
  const f=fixture({restored:{more:false,added:1},states:[{},{event_due_at:iso('21:00')},{}]})
  await f.scheduler.tick();assert.ok(f.calls.includes('prepare'))
})
test('hold window blocks edits and uses due time without discarding update',async()=>{
  const f=fixture({states:[{priority_until:iso('21:10'),queue_due_at:iso('21:10'),update_waiting:true}],editAt:iso('21:00')})
  await f.scheduler.tick();assert.ok(!f.calls.includes('send'));assert.ok(!f.calls.includes('edit'))
})
test('slot alert runs on startup then only at checkpoint',async()=>{
  const f=fixture();await f.scheduler.tick();f.time('21:05');await f.scheduler.tick();f.time('21:10');await f.scheduler.tick();assert.equal(f.calls.filter(x=>x==='alert').length,1);f.time('21:15');await f.scheduler.tick();assert.equal(f.calls.filter(x=>x==='alert').length,2);f.time('21:20');await f.scheduler.tick();assert.equal(f.calls.filter(x=>x==='alert').length,2)
})
test('alert failure retries inside active window but not before checkpoint',async()=>{
  const f=fixture({start:'21:15',alertError:true});await f.scheduler.tick();f.time('21:16');await f.scheduler.tick();assert.equal(f.calls.filter(x=>x==='alert').length,2)
})
test('disabled runtime performs no new work',async()=>{const f=fixture({enabled:false});await f.scheduler.tick();assert.deepEqual(f.calls,[])})
test('integration feature flag selects persistent scheduler without database request',()=>{
  const unexpected=()=>{throw Error('Unexpected database call')}
  const args={db:{rpc:unexpected,from:unexpected},queue:{claim:unexpected,finish:unexpected},source:{load:unexpected,authorName:unexpected,dueEvents:unexpected,finishEvent:unexpected},candidates:{context:unexpected,validate:unexpected},recovery:{due:unexpected,step:unexpected},token:()=>''}
  assert.equal(createPromotionIntegrationV2(args).reliability,null)
  const v2=createPromotionIntegrationV2({...args,reliabilityEnabled:true});assert.equal(typeof v2.reliability.run,'function');assert.equal(typeof v2.recovery.due,'function')
})
