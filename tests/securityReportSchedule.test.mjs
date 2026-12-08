import test from 'node:test'
import assert from 'node:assert/strict'
import {dailyScanWindow,createSecurityReportAdmission} from '../src/services/securityReports/securityReportSchedulePolicy.js'
import {createSecurityReportDailyScheduler} from '../src/services/securityReports/securityReportDailyScheduler.js'
import {createSecurityReportScheduleRepository,CLAIM_RPC,FINISH_RPC} from '../src/services/securityReports/securityReportScheduleRepository.js'
import {encodeStoredReport} from '../src/services/securityReports/reportStorageContract.js'
const before=Date.parse('2026-12-06T19:59:59Z'),due=before+1000
const healthy={allowed:true,warning:false,blocked:false,critical:false,emergency:false,active_manga_upload:false}
const good=()=>({status:'passed',summary:'All configured checks completed.',issues:[]})
function fixture(options={}) {
  let now=due,claims=0,reports=[],allowed=true,claimResult='claimed',finishResult=true
  const runtime=createSecurityReportDailyScheduler({enabled:true,clock:()=>now,repository:{async claim(){claims++;return claimResult},async finish({report}){reports.push(report);encodeStoredReport(report);return finishResult}},canScan:()=>allowed,collect:good,...options})
  return {runtime,reports,claims:()=>claims,time:v=>{now=v},allow:v=>{allowed=v},claim:v=>{claimResult=v},finish:v=>{finishResult=v}}
}
test('Cambodia date and 03:00 schedule cross UTC date boundary',()=>{
  assert.deepEqual(dailyScanWindow(before),{localDay:'2026-12-07',dueAt:'2026-12-06T20:00:00.000Z',due:false,nextScheduledAt:'2026-12-06T20:00:00.000Z'})
  assert.equal(dailyScanWindow(due).due,true)
  assert.equal(dailyScanWindow(due).nextScheduledAt,'2026-12-07T20:00:00.000Z')
  assert.throws(()=>dailyScanWindow(due,1440))
})
test('reuse existing memory gate, allow bounded flush during warning but defer scan',()=>{
  let state=healthy,opts;const gate=createSecurityReportAdmission(p=>{opts=p;return state})
  assert.equal(gate.canScan(),true);assert.equal(opts.estimatedJobMb,8)
  state={...healthy,warning:true,active_manga_upload:true};assert.equal(gate.canScan(),false);assert.equal(gate.canFlush(),true);assert.equal(opts.estimatedJobMb,4)
  state={...healthy,blocked:true};assert.equal(gate.canFlush(),false)
  state={...healthy,allowed:false};assert.equal(gate.canScan(),false)
  assert.equal(createSecurityReportAdmission(()=>{throw Error()}).canFlush(),false)
  assert.equal(createSecurityReportAdmission(()=>({allowed:true})).canScan(),false)
})
test('disabled by default and no work before local due time',async()=>{
  const x=fixture({enabled:false});assert.equal(x.runtime.start(),false);assert.equal(await x.runtime.tick(),'disabled');assert.equal(x.claims(),0)
  const y=fixture();y.time(before);try{assert.equal(y.runtime.start(),true);assert.equal(await y.runtime.tick(),'idle');assert.equal(y.claims(),0)}finally{await y.runtime.stop()}
})
test('daily completion is single-flight; no duplicate in same day; stable id after restart',async()=>{
  const x=fixture();try{x.runtime.start();const p=x.runtime.tick();assert.equal(p,x.runtime.tick());assert.equal(await p,'passed');assert.equal(await x.runtime.tick(),'idle');assert.equal(x.claims(),1);assert.equal(x.reports.length,1)}finally{await x.runtime.stop()}
  const y=fixture();try{y.runtime.start();await y.runtime.tick();assert.equal(y.reports[0].id,x.reports[0].id);y.time(due+86400000);await y.runtime.tick();assert.notEqual(y.reports[0].id,y.reports[1].id)}finally{await y.runtime.stop()}
})
test('load deferral does not claim or scan, recovers after backoff',async()=>{
  const x=fixture();x.allow(false);try{x.runtime.start();assert.equal(await x.runtime.tick(),'deferred');assert.equal(x.claims(),0);x.allow(true);assert.equal(await x.runtime.tick(),'deferred');x.time(due+300000);assert.equal(await x.runtime.tick(),'passed')}finally{await x.runtime.stop()}
})
test('database completed or busy does not launch a duplicate collector',async()=>{
  for(const result of ['completed','busy']){const x=fixture({collect:()=>{assert.fail('collector must not run')}});x.claim(result);try{x.runtime.start();assert.equal(await x.runtime.tick(),result);assert.equal(x.reports.length,0)}finally{await x.runtime.stop()}}
})
test('failed and invalid checks are recorded as failed, not passed',async()=>{
  for(const collect of [()=>{throw Error('sensitive token')},()=>({status:'passed',summary:'bad',issues:[{key:'a'}]})]){const x=fixture({collect});try{x.runtime.start();assert.equal(await x.runtime.tick(),'failed');assert.equal(x.reports[0].status,'failed');assert.ok(!x.reports[0].summary.includes('sensitive'))}finally{await x.runtime.stop()}}
})
test('lost lease never marks completed',async()=>{
  const x=fixture();x.finish(false);try{x.runtime.start();assert.equal(await x.runtime.tick(),'lease_lost');assert.equal(x.runtime.snapshot().completedDay,null)}finally{await x.runtime.stop()}
})
test('repository uses scoped RPC and bounded timeout; storage contract validated',async()=>{
  let calls=[];const repo=createSecurityReportScheduleRepository({rpc(name,args){calls.push({name,args});return {async abortSignal(signal){assert.equal(signal.aborted,false);return {data:name===CLAIM_RPC?'claimed':true,error:null}}}}})
  assert.equal(await repo.claim({localDay:'2026-12-07',dueAt:new Date(due).toISOString(),token:'token'}),'claimed')
  const x=fixture();try{x.runtime.start();await x.runtime.tick();assert.equal(await repo.finish({localDay:'2026-12-07',token:'token',report:x.reports[0]}),true)}finally{await x.runtime.stop()}
  assert.equal(calls[1].name,FINISH_RPC);assert.equal(calls[1].args.p_report.type,'daily_scan')
  const bad=createSecurityReportScheduleRepository({rpc(){return {async abortSignal(){return {error:{message:'private'},data:null}}}}})
  await assert.rejects(bad.claim({}),/schedule unavailable/)
})
