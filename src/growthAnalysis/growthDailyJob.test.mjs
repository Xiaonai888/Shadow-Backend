import test from 'node:test'
import assert from 'node:assert/strict'
import {createGrowthDailyJob} from './growthDailyJob.service.js'

const fixed=Date.parse('2026-12-26T01:00:00Z') // 08:00 Cambodia
const day='2026-12-25'
const logger={info(){},error(){}}
function harness({now=fixed,reportStatus='observed',issues=[],captureStatus='persisted',fail=null,cleanupEnabled=false}={}) {
  const calls=[]
  let current=now
  const services={
    snapshots:{async capture(target){calls.push(['capture',target]);if(fail==='capture')throw Object.assign(Error('secret'),{code:'GROWTH_DB_FAILED',dbCode:'42501'});return {status:captureStatus,snapshot:{date:target}}}},
    reports:{async report(period,end){calls.push(['report',period,end]);if(fail==='report')throw Error('secret token');return {period,end,status:reportStatus,diagnosis:{issues}}}},
    memory:{async observe(report){calls.push(['memory',report.end]);if(fail==='memory')throw Error('leak secret');return issues.length}},
    cleanup:{async runDaily(){calls.push(['cleanup']);return {status:'completed'}}},
  }
  const job=createGrowthDailyJob({clock:()=>current,logger,services,cleanupEnabled})
  return {job,calls,setTime:n=>{current=n}}
}
const issue={id:'decline_active_readers',metric:'active_readers',current:50,previous:100}

test('before 07 Cambodia no database activity',async()=>{
  const h=harness({now:Date.parse('2026-12-25T23:30:00Z')})
  assert.equal((await h.job.runDue()).status,'not_due')
  assert.equal(h.calls.length,0)
})
test('07:00+ completed yesterday, exactly one pass',async()=>{
  const h=harness({issues:[issue]})
  assert.equal((await h.job.runDue()).status,'observed')
  assert.deepEqual(h.calls,[['capture',day],['report','daily',day],['memory',day]])
  assert.equal((await h.job.runDue()).status,'already_attempted')
  assert.equal(h.calls.length,3)
})
test('partial report never writes problem memory',async()=>{
  const h=harness({reportStatus:'partial',issues:[issue]})
  assert.equal((await h.job.runDue()).status,'partial')
  assert.deepEqual(h.calls,[['capture',day],['report','daily',day]])
})
test('complete report without issues does not call memory',async()=>{
  const h=harness()
  assert.equal((await h.job.runDue()).issues_recorded,0)
  assert.equal(h.calls.length,2)
})
test('cleanup default off, explicit cleanup triggers only one bounded cleanup',async()=>{
  const h=harness({cleanupEnabled:true})
  assert.equal((await h.job.runDue()).cleanup,'completed')
  assert.equal(h.calls.filter(x=>x[0]==='cleanup').length,1)
})
test('db failures are visible, sanitized, not hourly retried',async()=>{
  const h=harness({fail:'capture'})
  const first=await h.job.runDue()
  assert.deepEqual({status:first.status,stage:first.stage,code:first.code,db_code:first.db_code},
    {status:'failed',stage:'snapshot_capture',code:'GROWTH_DB_FAILED',db_code:'42501'})
  assert.doesNotMatch(JSON.stringify(first),/secret/)
  assert.equal((await h.job.runDue()).status,'already_attempted')
  assert.equal(h.calls.length,1)
})
test('report error never triggers memory and contains no secrets',async()=>{
  const h=harness({issues:[issue],fail:'report'})
  const out=await h.job.runDue()
  assert.equal(out.status,'failed')
  assert.equal(out.stage,'daily_report')
  assert.doesNotMatch(JSON.stringify(out),/secret/)
  assert.equal(h.calls.length,2)
})
test('new Cambodia day permits new single attempt',async()=>{
  const h=harness()
  await h.job.runDue()
  h.setTime(Date.parse('2026-12-27T01:00:00Z'))
  const next=await h.job.runDue()
  assert.equal(next.target,'2026-12-26')
  assert.equal(h.calls.filter(x=>x[0]==='capture').length,2)
})
test('invalid snapshot fails closed without report',async()=>{
  const h=harness({captureStatus:'missing'})
  const x=await h.job.runDue()
  assert.equal(x.status,'failed')
  assert.equal(h.calls.length,1)
})
test('reject unbounded or malformed report',async()=>{
  const h=harness({issues:Array.from({length:6},()=>issue)})
  assert.equal((await h.job.runDue()).code,'GROWTH_DAILY_INVALID_REPORT')
  assert.equal(h.calls.length,2)
})
