import test from 'node:test'
import assert from 'node:assert/strict'
import {
  observeSharedPromotionStart, observeSharedPromotionOutcome, observeSharedPromotionFailure,
} from '../services/sharedPromotionRuntimeEvidence.service.js'
import { createWorkerRuntimeObservations } from '../services/workerRuntimeObservations.service.js'

const t=1800000000000
function monitor(){return createWorkerRuntimeObservations({clock:()=>t})}
function empty(){return {dispatch:{state:'ok',batches:0,added:0,more:false},publish:{state:'ok',linked:0,skipped:0,worker:{state:'idle'}}}}

test('records no-work only as a candidate and never a confirmed empty RPC',()=>{
  const m=monitor()
  observeSharedPromotionStart(m.observe)
  observeSharedPromotionOutcome(empty(),m.observe)
  const s=m.snapshot(), row=s.workers[0]
  assert.equal(row.worker,'shared_promotion')
  assert.equal(row.counts.shared_cycle,1)
  assert.equal(row.potential_no_work_cycles,1)
  assert.equal(row.confirmed_empty_operations,null)
  assert.equal(row.empty_operations_are_waste,false)
  assert.equal(s.new_db_requests,0)
  assert.equal(s.new_timers,0)
})

test('productive dispatch and linked publish never appear as empty',()=>{
  const m=monitor()
  observeSharedPromotionStart(m.observe)
  observeSharedPromotionOutcome({dispatch:{state:'ok',batches:1,added:3,more:false},publish:{state:'ok',linked:2,skipped:0,worker:{state:'published'}}},m.observe)
  assert.equal(m.snapshot().workers[0].counts.shared_productive,1)
  assert.equal(m.snapshot().workers[0].counts.shared_no_work_candidate,undefined)
})

test('error and incomplete responses remain distinct from idle',()=>{
  const m=monitor()
  observeSharedPromotionOutcome({dispatch:{state:'failed'},publish:{state:'ok'}},m.observe)
  observeSharedPromotionOutcome({dispatch:{state:'ok',batches:0,added:0,more:false},publish:{}},m.observe)
  observeSharedPromotionOutcome({dispatch:{state:'ok',batches:0,added:0,more:false},publish:{state:'ok',linked:0,skipped:0,worker:{state:'busy'}}},m.observe)
  observeSharedPromotionFailure(m.observe)
  const row=m.snapshot().workers[0]
  assert.equal(row.counts.shared_failure,2)
  assert.equal(row.counts.shared_unknown,2)
  assert.equal(row.potential_no_work_cycles,0)
})

test('no private identifiers or arbitrary worker names enter the bounded monitor',()=>{
  const m=monitor()
  observeSharedPromotionOutcome({...empty(),secret:'private_payout_token'},m.observe)
  assert.doesNotMatch(JSON.stringify(m.snapshot()),/private_payout_token/)
  assert.equal(m.observe('secret-worker','shared_cycle'),false)
})

test('broken instrumentation never interrupts publishing',()=>{
  const bad=()=>{throw Error('telemetry offline')}
  assert.doesNotThrow(()=>observeSharedPromotionStart(bad))
  assert.doesNotThrow(()=>observeSharedPromotionOutcome(empty(),bad))
  assert.doesNotThrow(()=>observeSharedPromotionFailure(bad))
})

// Assessment gates use the same process-local observations as the runtime.
import { buildWorkerOptimizationAssessment } from '../services/workerOptimizationAssessment.service.js'

function assess(counts,windows=3){return buildWorkerOptimizationAssessment({status:'partial_process_observation',workers:[{worker:'shared_promotion',counts,worker_observed_windows:windows}]})}

test('high candidate no-work cycles become review only, with no savings claim',()=>{
  const r=assess({shared_cycle:40,shared_no_work_candidate:38,shared_productive:2})
  const row=r.workers[0]
  assert.equal(row.status,'REVIEW_REQUIRED')
  assert.equal(row.priority,'medium')
  assert.equal(row.signal,'REPEATED_NO_WORK_CANDIDATES')
  assert.equal(row.candidate_no_work_rate_percent,95)
  assert.equal(row.empty_operations,null)
  assert.equal(row.empty_rate_percent,null)
  assert.equal(row.scenarios,null)
  assert.equal(row.avoided_database_requests_confirmed,null)
  assert.equal(row.auto_sleep_allowed,false)
  assert.equal(r.no_new_database_requests,true)
  assert.equal(r.no_new_scheduler,true)
})

test('one window of candidate signals is insufficient evidence',()=>{
  const r=assess({shared_cycle:100,shared_no_work_candidate:100},1)
  assert.equal(r.workers[0].status,'INSUFFICIENT_EVIDENCE')
  assert.equal(r.workers[0].priority,'unknown')
})

test('failed shared cycles take precedence over no-work candidate rate',()=>{
  const r=assess({shared_cycle:20,shared_no_work_candidate:15,shared_productive:1,shared_failure:4})
  assert.equal(r.workers[0].priority,'high')
  assert.equal(r.workers[0].signal,'ERRORS_NEED_REVIEW')
  assert.equal(r.workers[0].scenarios,null)
})

test('missing shared outcomes never imply zero database cost',()=>{
  const r=buildWorkerOptimizationAssessment({status:'unavailable',workers:[]})
  assert.equal(r.workers.length,0)
  assert.equal(r.status,'insufficient_evidence')
  assert.match(r.limitations,/not confirmed empty database operations/)
})
