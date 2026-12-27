import test from 'node:test'
import assert from 'node:assert/strict'
import {dueGrowthPeriods} from './growthReportSchedule.js'
import {runScheduledReports} from './growthScheduledReports.js'
import {buildGrowthAdvisorInput} from './growthAdvisorInput.js'
const issue={id:'decline_active_readers',metric:'active_readers',current:50,previous:100}
test('Monday and first day overlap',()=>assert.deepEqual(dueGrowthPeriods('2026-06-01'),['weekly','monthly']))
test('ordinary day no reports',()=>assert.deepEqual(dueGrowthPeriods('2026-12-27'),[]))
test('invalid date rejected',()=>assert.throws(()=>dueGrowthPeriods('2026-02-30')))
test('only observed reports write memory',async()=>{let writes=0;const result=await runScheduledReports({day:'2026-06-01',target:'2026-05-31',reports:{report:async(period,end)=>({period,end,status:period==='weekly'?'observed':'partial',diagnosis:{issues:[issue]}})},memory:{observe:async()=>++writes}});assert.equal(writes,1);assert.equal(result.length,2)})
test('wrong report rejected',async()=>assert.rejects(runScheduledReports({day:'2026-06-01',target:'2026-05-31',reports:{report:async()=>({})},memory:{}})))
test('advisor input excludes arbitrary fields',()=>{const r=buildGrowthAdvisorInput({period:'daily',end:'2026-12-26',status:'observed',secret:'secret',diagnosis:{issues:[{...issue,token:'secret'}]}});assert.doesNotMatch(JSON.stringify(r),/secret/);assert.equal(r.issues[0].priority,'high')})
