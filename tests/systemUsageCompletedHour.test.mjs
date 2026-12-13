import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCompletedUsageHour, materializeCompletedUsageHour } from '../src/services/systemUsageCompletedHour.service.js'

const end = Date.parse('2026-12-13T08:00:00Z')
const step = 900000
const iso = n => new Date(n).toISOString()
const snapshots = () => Array.from({length:4}, (_,i) => ({
  window_start: iso(end - (4-i)*step), window_end: iso(end - (3-i)*step),
  request_count: 10+i, bytes: 100+i, errors: i,
  payload: {interval_minutes:15, available_minutes:15, summary_rows:[], top_rows:[]},
}))
function builder(rows, granularity, sourceType) {
  assert.equal(granularity,'hour'); assert.equal(sourceType,'snapshot')
  const total = field => rows.reduce((n,r)=>n+Number(r[field]),0)
  const count=total('request_count'), bytes=total('bytes'), errors=total('errors')
  return [{granularity, bucket_start:rows[0].window_start, bucket_end:rows.at(-1).window_end,
    request_count:count,bytes,errors,source_rows:rows.length,
    payload:{top_rows:[],summary_rows:[{count,bytes,errors}],resource_cost_attribution:{coverage:{totals_discrepancy:false}}}}]
}
function fixture({ existing=null, rows=snapshots(), fail=null }={}) {
  const calls=[]; let saved
  const client={from(table){return {
    select(columns){calls.push(['select',table,columns]);return this},
    eq(){return this}, gte(){return this},lt(){return this},order(){return this},
    async maybeSingle(){return {data:existing,error:fail==='identity'?new Error('test'):null}},
    async limit(n){assert.equal(n,5);return {data:rows,error:fail==='read'?new Error('test'):null}},
    async upsert(row,options){calls.push(['upsert',table,options]); saved=row;return {error:fail==='write'?new Error('test'):null}},
  }}}
  return {calls,client,get saved(){return saved},run:(windowEnd=end,buildRollups=builder)=>materializeCompletedUsageHour({client,windowEnd,buildRollups})}
}
test('completed hour is built once from four ordered windows',()=>{
  const result=buildCompletedUsageHour({windowEnd:end,snapshots:snapshots().reverse(),buildRollups:builder})
  assert.equal(result.request_count,46);assert.equal(result.bytes,406);assert.equal(result.errors,6)
  assert.equal(result.payload.materialization.observed_minutes,60)
})
test('missing, repeated, partial and malformed windows never finalize',()=>{
  const rows=snapshots(); const partial=snapshots();partial[2].payload.available_minutes=14
  const malformed=snapshots();malformed[0].window_end=iso(end)
  for(const input of [rows.slice(1),[rows[0],rows[0],rows[2],rows[3]],partial,malformed,[...rows,rows[0]]]){
    assert.equal(buildCompletedUsageHour({windowEnd:end,snapshots:input,buildRollups:()=>{throw Error('must not build')}}),null)
  }
})
test('unsafe counters rejected',()=>{
  const rows=snapshots();rows[0].request_count=-1
  assert.throws(()=>buildCompletedUsageHour({windowEnd:end,snapshots:rows,buildRollups:builder}),/counter/)
})
test('incorrect builder totals rejected',()=>{
  assert.throws(()=>buildCompletedUsageHour({windowEnd:end,snapshots:snapshots(),buildRollups:(...args)=>{const r=builder(...args);r[0].bytes++;return r}}),/reconcile/)
})
test('incorrect breakdown rejected',()=>{
  assert.throws(()=>buildCompletedUsageHour({windowEnd:end,snapshots:snapshots(),buildRollups:(...args)=>{const r=builder(...args);r[0].payload.summary_rows[0].errors++;return r}}),/breakdown/)
})
test('other persistence ticks make no database calls',async()=>{
  const f=fixture();assert.equal((await f.run(end-step)).status,'not_due');assert.deepEqual(f.calls,[])
})
test('existing persisted identity survives restart; no read of snapshots and no writes',async()=>{
  const f=fixture({existing:{id:1}});assert.equal((await f.run()).status,'already_present');assert.equal(f.calls.length,1)
})
test('new completed hour uses two reads and insert-only conflict protection',async()=>{
  const f=fixture();assert.equal((await f.run()).status,'persisted_or_already_present');assert.equal(f.calls.length,3)
  assert.deepEqual(f.calls[2],['upsert','system_usage_rollups',{onConflict:'granularity,bucket_start,bucket_end',ignoreDuplicates:true}]);assert.equal(f.saved.request_count,46)
})
test('incomplete snapshots do not write or delete',async()=>{
  const f=fixture({rows:snapshots().slice(0,3)});assert.equal((await f.run()).status,'incomplete');assert.equal(f.calls.length,2);assert.equal(f.saved,undefined)
})
test('database errors stop the operation',async()=>{
  for(const fail of ['identity','read','write']){const f=fixture({fail});await assert.rejects(f.run(),/failed/)}
})

test('existing persistence entry point closes UTC day and month only when due', async () => {
  const seen = []
  const client = { from(table) {
    assert.equal(table, 'system_usage_rollups')
    return { select(columns) { assert.equal(columns, 'id'); return this },
      eq(key, value) { if (key === 'granularity') seen.push(value); return this },
      async maybeSingle() { return {data:{id:1},error:null} },
    }
  } }
  const run = windowEnd => materializeCompletedUsageHour({client, windowEnd, buildRollups:builder})
  await run(Date.parse('2026-12-14T00:00:00Z'))
  assert.deepEqual(seen.splice(0), ['hour','day'])
  await run(Date.parse('2027-01-01T00:00:00Z'))
  assert.deepEqual(seen.splice(0), ['hour','day','month'])
  await run(Date.parse('2027-01-01T01:00:00Z'))
  assert.deepEqual(seen.splice(0), ['hour'])
  await run(Date.parse('2027-01-01T01:15:00Z'))
  assert.deepEqual(seen, [])
})
