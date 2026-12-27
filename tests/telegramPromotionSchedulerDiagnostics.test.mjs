import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createPromotionScheduler } from '../src/services/telegramPromotion/scheduler.service.js'
import {
  createPromotionSchedulerDiagnostics,
  getPromotionSchedulerDiagnosticWindow,
  buildPromotionSchedulerDiagnosticHistory,
} from '../src/services/telegramPromotion/schedulerDiagnostics.service.js'
import { createSystemUsageReportBundleBuilder } from '../src/services/systemUsageReportBundle.service.js'

const WINDOW=15*60*1000
let nextStart=Date.parse('2026-12-25T12:00:00Z')
const stamp=()=>{const time=nextStart;nextStart+=WINDOW;return time}
const settings={language:'km',enabled:true,channel_id:'test-channel-not-exported',enabled_at:'2026-12-24T00:00:00Z',schedule:[]}
const iso=time=>new Date(time).toISOString()
function fixture({states=[{}],more=false,added=0,editDue=null,prepare={queued:0,skipped:0,retry:1},send={state:'sent'},languages=['km'],dueFails=false,editFails=false,destinations=null}={}){
  const start=stamp()
  let now=start,index=0
  const calls=[]
  const log=(label,value)=>async(...args)=>{calls.push(label);return typeof value==='function'?value(...args):value}
  const due=log('due',()=>{if(dueFails)throw Error('private-test-error');return states[Math.min(index++,states.length-1)]})
  const recovery={step:log('recover',{more,added}),due}
  const worker={run:log('send',send)}
  const v2={
    recovery,worker,supports:()=>true,reliability:{run:log('slot',{state:'idle',nextAt:Infinity})},
    prepare:log('prepare',prepare),updateQueue:{nextEditDue:log('edit_due',()=>{if(editFails)throw Error('private-test-edit-error');return typeof editDue==='function'?editDue(now):editDue})},
    editWorker:{run:log('edit',{state:'edited'})},nextSlot:()=>Infinity,
    ...(destinations?{destinations:{run:log('destinations',()=>({next:now+destinations,problem:null}))}}:{}),
  }
  const scheduler=createPromotionScheduler({
    queue:{settings:log('settings',languages.map(language=>({...settings,language})))},
    source:{},candidates:{},worker,recovery,v2,enabled:()=>true,
    token:()=> '123:test-token-not-exported',clock:()=>now,
  })
  return {start,scheduler,calls,advance:ms=>{now+=ms},row:()=>getPromotionSchedulerDiagnosticWindow(start,start+WINDOW)}
}
test('idle, repeated due state, successful NULL edit lookup, cache hits and expiry',async()=>{
  const f=fixture()
  assert.equal(await f.scheduler.tick(),600000)
  assert.equal(await f.scheduler.tick(),180000)
  assert.deepEqual(f.calls,['settings','slot','due','recover','edit_due','slot','due','recover'])

  f.advance(180000)
  await f.scheduler.tick()

  const c=f.row().counts
  assert.equal(c['all.tick.calls'],3)
  assert.equal(c['all.settings.calls'],2)
  assert.equal(c['all.settings.cache_hit'],1)
  assert.equal(c['km.v2.due.calls'],3)
  assert.equal(c['km.v2.due.after_slot_recovery'],3)
  assert.equal(c['km.v2.due.empty_state'],3)
  assert.equal(c['km.v2.due.same_state'],2)
  assert.equal(c['km.edit_due.calls'],2)
  assert.equal(c['km.edit_due.empty'],2)
  assert.equal(c['km.edit_due.cache_hit'],1)
  assert.equal(c['km.edit_due.invalidate_expired_or_changed'],1)
  assert.equal(c['all.next.km_edit_cache_expiry'],1)
})
test('recovery continuation keeps the existing five-second delay and counts refreshes',async()=>{
  const f=fixture({more:true,added:2})
  assert.equal(await f.scheduler.tick(),5000)
  assert.deepEqual(f.calls,['settings','slot','due','recover','due'])
  const c=f.row().counts
  assert.equal(c['km.v2.due.calls'],2)
  assert.equal(c['km.v2.due.after_update_recovery'],1)
  assert.equal(c['km.update_recovery.more'],1)
  assert.equal(c['km.update_recovery.added'],2)
  assert.equal(c['all.next.km_recovery_more'],1)
  assert.equal(c['all.delay.le_5s'],1)
})
test('prepare no-progress cooldown is preserved; no additional RPC on second tick',async()=>{
  const f=fixture({states:[{event_due_at:iso(nextStart-1000)}]})
  assert.equal(await f.scheduler.tick(),60000)
  assert.equal(await f.scheduler.tick(),60000)
  assert.deepEqual(f.calls,['settings','slot','due','recover','prepare','due','slot','due','recover'])
  const c=f.row().counts
  assert.equal(c['km.v2.due.calls'],3)
  assert.equal(c['km.v2.due.after_prepare'],1)
  assert.equal(c['km.prepare.cooldown_hit'],1)
  assert.equal(c['km.update_prepare.queued_zero'],1)
  assert.equal(c['km.update_prepare.retry'],1)
  assert.equal(c['all.next.km_prepare_retry'],2)
})
test('scheduled queue send remains first and its result and due refresh are measured',async()=>{
  const f=fixture({states:[{scheduled_ready:true,queue_due_at:iso(nextStart-1000)},{}]})
  assert.equal(await f.scheduler.tick(),600000)
  assert.deepEqual(f.calls,['settings','slot','due','send','due','recover'])
  const c=f.row().counts
  assert.equal(c['km.queue_send.state.sent'],1)
  assert.equal(c['km.v2.due.after_send'],1)
  assert.equal(c['km.v2.due.queue_ready'],1)
  assert.equal(c['km.v2.due.changed_state'],2)
})
test('edit ready executes once and refreshes runtime due without adding a lookup',async()=>{
  const f=fixture({editDue:now=>iso(now-1000)})
  assert.equal(await f.scheduler.tick(),60000)
  assert.deepEqual(f.calls,['settings','slot','due','recover','edit_due','edit','due'])
  const c=f.row().counts
  assert.equal(c['km.edit_due.calls'],1)
  assert.equal(c['km.edit_due.ready'],1)
  assert.equal(c['km.edit_send.state.edited'],1)
  assert.equal(c['km.v2.due.after_edit_send'],1)
  assert.equal(c['all.next.km_edit_send_retry'],1)
})
test('failed due RPC is separate from an empty state; existing retry remains',async()=>{
  const f=fixture({dueFails:true})
  assert.equal(await f.scheduler.tick(),60000)
  assert.deepEqual(f.calls,['settings','slot','due','recover'])
  const c=f.row().counts
  assert.equal(c['km.v2.due.calls'],1)
  assert.equal(c['km.v2.due.error'],1)
  assert.equal(c['km.v2.due.empty_state'],undefined)
  assert.equal(c['all.next.km_stage_error'],1)
  assert.ok(!JSON.stringify(f.row()).includes('private-test-error'))
})
test('failed edit lookup never becomes cached empty',async()=>{
  const f=fixture({editFails:true})
  assert.equal(await f.scheduler.tick(),60000)
  assert.equal(await f.scheduler.tick(),60000)
  assert.equal(f.calls.filter(x=>x==='edit_due').length,2)
  const c=f.row().counts
  assert.equal(c['km.edit_due.error'],2)
  assert.equal(c['km.edit_due.empty'],undefined)
})
test('two languages and destination deadline stay distinct',async()=>{
  const f=fixture({languages:['km','en'],destinations:15000})
  assert.equal(await f.scheduler.tick(),15000)
  const c=f.row().counts
  assert.equal(c['all.settings.calls'],1)
  assert.equal(c['km.v2.due.calls'],1)
  assert.equal(c['en.v2.due.calls'],1)
  assert.equal(c['all.next.km_destinations'],1)
  assert.equal(c['all.delay.le_15s'],1)
})
test('start, wake, earlier timer and stop are measured without starting extra queries',()=>{
  const f=fixture()
  try {
    assert.equal(f.scheduler.start(),true)
    assert.equal(f.scheduler.start(),false)
    assert.equal(f.scheduler.wake(),true)
  } finally { f.scheduler.stop() }
  const c=f.row().counts
  assert.equal(c['all.start'],1)
  assert.equal(c['all.wake'],1)
  assert.equal(c['all.settings.invalidate'],2)
  assert.equal(c['all.schedule.start'],1)
  assert.equal(c['all.schedule.kept_earlier'],1)
  assert.equal(c['all.stop'],1)
  assert.deepEqual(f.calls,[])
})
test('stored window survives memory rollover contract, live duplicate not counted twice; report includes evidence',async()=>{
  const t=stamp()
  let now=t
  const a=createPromotionSchedulerDiagnostics({clock:()=>now})
  const b=createPromotionSchedulerDiagnostics({clock:()=>now})
  a.count('km','v2.due.calls',2)
  b.count('km','v2.due.calls',1)
  const saved=getPromotionSchedulerDiagnosticWindow(t,t+WINDOW)
  assert.equal(saved.scheduler_instances_observed.length,2)
  assert.equal(saved.counts['km.v2.due.calls'],3)
  // Simulate JSONB round-trip and a live in-memory duplicate.
  const stored=[{window_start:iso(t),window_end:iso(t+WINDOW),payload:{telegram_promotion_scheduler:JSON.parse(JSON.stringify(saved))}}]
  now=t+WINDOW
  a.count('km','v2.due.calls',4)
  const data=buildPromotionSchedulerDiagnosticHistory(stored,t,t+2*WINDOW)
  assert.equal(data.stored_windows,1)
  assert.equal(data.live_windows,1)
  assert.equal(data.counts['km.v2.due.calls'],7)
  assert.equal(data.process_instances_observed,1)
  // Existing production writer preserves additional JSON payload fields;
  // existing evidence renderer includes the history object as "usage".
  const persistence=readFileSync(new URL('../src/services/systemUsagePersistence.service.js',import.meta.url),'utf8')
  const report=readFileSync(new URL('../src/services/systemUsageReport.service.js',import.meta.url),'utf8')
  assert.match(persistence,/telegram_promotion_scheduler: getPromotionSchedulerDiagnosticWindow\(windowStart, windowEnd\)/)
  assert.match(persistence,/buildPromotionSchedulerDiagnosticHistory\(stored, fromMs, toMs\)/)
  assert.match(report,/usage: history,/)
  assert.match(report,/name: 'Evidence\.json', data: bundle\.json/)
  const builder=createSystemUsageReportBundleBuilder({
    normalizeRange:()=>({from:iso(t),to:iso(t+2*WINDOW)}),loadHistory:async()=>({telegram_promotion_scheduler:data}),
    loadIncidents:async()=>[],buildStats:()=>({}),
    renderers:{summaryMd:()=>'',problemsMd:()=>'',csv:()=>'',breakdownCsv:()=>'',json:({history})=>JSON.stringify({usage:history})},
  })
  const bundle=await builder(iso(t),iso(t+2*WINDOW),'full-zip')
  assert.equal(JSON.parse(bundle.json).usage.telegram_promotion_scheduler.counts['km.v2.due.calls'],7)
})
test('bounded counters, instance count, scopes, retention, no raw data exported',()=>{
  const t=stamp()
  let now=t
  const d=createPromotionSchedulerDiagnostics({clock:()=>now})
  for(let i=0;i<500;i++)d.count('private-user-identifier','metric_'+i)
  for(let i=0;i<10;i++)createPromotionSchedulerDiagnostics({clock:()=>now}).count('km','test')
  const row=getPromotionSchedulerDiagnosticWindow(t,t+WINDOW)
  assert.ok(Object.keys(row.counts).length<=384)
  assert.ok(row.dropped_counter_updates>0)
  assert.equal(row.scheduler_instances_observed.length,8)
  assert.equal(row.scheduler_instance_overflow,true)
  assert.ok(!JSON.stringify(row).includes('private-user-identifier'))
  assert.ok(!JSON.stringify(row).includes('test-channel-not-exported'))
  for(let i=1;i<=193;i++){now=t+i*WINDOW;d.count('km','tick')}
  assert.equal(getPromotionSchedulerDiagnosticWindow(t,t+WINDOW),null)
  const old={window_start:row.window_start,window_end:row.window_end,payload:{telegram_promotion_scheduler:row}}
  const restored=buildPromotionSchedulerDiagnosticHistory([old],t,t+WINDOW)
  assert.equal(restored.stored_windows,1)
  assert.equal(restored.windows[0].dropped_counter_updates,row.dropped_counter_updates)
  const absent=buildPromotionSchedulerDiagnosticHistory([{window_start:row.window_start,window_end:row.window_end,payload:{}}],t,t+WINDOW)
  assert.equal(absent.status,'no_retained_evidence')
  assert.deepEqual(absent.counts,{})
})
test('actual timer trigger and failed settings backoff stay observable',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const start=stamp()
  let calls=0
  const scheduler=createPromotionScheduler({
    queue:{async settings(){calls++;throw Error('test failure')}},source:{},candidates:{},worker:{},recovery:{},
    enabled:()=>true,token:()=>'',clock:()=>start,
  })
  try {
    scheduler.start()
    t.mock.timers.tick(1000)
    await new Promise(resolve=>setImmediate(resolve))
    assert.equal(calls,1)
    const c=getPromotionSchedulerDiagnosticWindow(start,start+WINDOW).counts
    assert.equal(c['all.run.start'],1)
    assert.equal(c['all.settings.error'],1)
    assert.equal(c['all.tick.error'],1)
    assert.equal(c['all.timer.error_backoff'],1)
    assert.equal(c['all.timer_delay.le_60s'],1)
    t.mock.timers.tick(59000)
    await new Promise(resolve=>setImmediate(resolve))
    assert.equal(calls,1)
    t.mock.timers.tick(1000)
    await new Promise(resolve=>setImmediate(resolve))
    assert.equal(calls,2)
  } finally {scheduler.stop()}
})
