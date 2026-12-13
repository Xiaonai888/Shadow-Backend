import test from 'node:test'
import assert from 'node:assert/strict'
import { buildSystemUsageDailySummary, appendSystemUsageDailySummary } from '../src/services/systemUsageDailySummaryBuilder.service.js'

const day = '2026-12-12'
const sourceKind = 'observed_aggregates'
const start = Date.parse('2026-12-11T17:00:00.000Z')
const iso = ms => new Date(ms).toISOString()
const digest = n => n.toString(16).padStart(64, '0')
function archive(n, offset = n - 1, { complete = false, nulls = false } = {}) {
  const totals = { count: n, bytes: n * 10, errors: n % 3, requests: nulls ? null : n }
  const entry = { archive_key: digest(n), source_kind: sourceKind,
    window_from: iso(start + offset * 900000), window_to: iso(start + (offset + 1) * 900000),
    manifest: { sha256: digest(n + 1000) }, source_rows: 2, group_count: 2,
    totals, source_complete: complete, coverage: { event_level_complete: complete } }
  const recovered = { from: entry.window_from, to: entry.window_to, manifest_sha256: entry.manifest.sha256,
    summary: { complete_group_list: true, source_rows: 2, group_count: 2, totals,
      groups: [
        { dimensions: { provider: 'supabase', feature: 'reader', source_route: '/a' }, counters: totals },
        { dimensions: { provider: 'supabase', feature: 'author', source_route: '/b' }, counters: {count:0,bytes:0,errors:0,requests:null} },
      ] } }
  return { entry, recovered }
}
const build = archives => buildSystemUsageDailySummary({day,sourceKind,archives})
const append = (prior, old, delta) => appendSystemUsageDailySummary({day,sourceKind,prior,entries:[...old,...delta].map(a=>a.entry),archives:delta})
function reorder(value) {
  if (Array.isArray(value)) return value.map(reorder)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).reverse().map(([k,v])=>[k,reorder(v)]))
  return value
}

test('incremental output exactly matches full rebuild for 95 existing and one new window',()=>{
  const all=Array.from({length:96},(_,i)=>archive(i+1))
  const prior=build(all.slice(0,95))
  assert.deepEqual(append(prior,all.slice(0,95),all.slice(95)),build(all))
})
test('JSONB object-key reordering does not invalidate a persisted canonical digest',()=>{
  const a=archive(1),b=archive(2)
  assert.deepEqual(append(reorder(build([a])),[a],[b]),build([a,b]))
})
test('late archive filling an earlier gap preserves chronological keys and coverage',()=>{
  const a=archive(1),b=archive(2),c=archive(3)
  assert.deepEqual(append(build([a,c]),[c,a],[b]),build([a,b,c]))
})
test('null metrics remain unknown until measured; grouped totals reconcile',()=>{
  const a=archive(1,0,{nulls:true}),b=archive(2,1,{nulls:true}),c=archive(3)
  const ab=append(build([a]),[a],[b]);assert.equal(ab.totals.requests,null)
  const abc=append(ab,[a,b],[c]);assert.equal(abc.totals.requests,3);assert.deepEqual(abc,build([a,b,c]))
})
test('fully measured event coverage is distinguished from grouped-only coverage',()=>{
  const all=Array.from({length:96},(_,i)=>archive(i+1,i,{complete:true}))
  const done=append(build(all.slice(0,95)),all.slice(0,95),all.slice(95))
  assert.equal(done.coverage.full_day_windows,true);assert.equal(done.coverage.status,'complete')
  assert.deepEqual(done,build(all))
  const partial=[...all.slice(0,95),archive(96)]
  const grouped=append(build(partial.slice(0,95)),partial.slice(0,95),partial.slice(95))
  assert.equal(grouped.coverage.full_day_windows,true);assert.equal(grouped.coverage.event_level_complete,false)
})
test('corrupted persisted digest or breakdown cannot be reused',()=>{
  const a=archive(1),b=archive(2),prior=build([a])
  assert.throws(()=>append({...prior,summary_sha256:digest(999)},[a],[b]),/reconciliation/)
  const damaged=structuredClone(prior);damaged.breakdown[0].counters.count++
  assert.throws(()=>append(damaged,[a],[b]),/reconcile/)
})
test('old index metadata changing cannot silently modify saved totals',()=>{
  const a=archive(1),b=archive(2),prior=build([a]);const changed=structuredClone(a)
  changed.entry.source_rows++
  assert.throws(()=>append(prior,[changed],[b]),/reconciliation/)
})
test('missing old key or overlap with old window is rejected',()=>{
  const a=archive(1),b=archive(2),c=archive(3,0)
  assert.throws(()=>append(build([a,b]),[a],[c]),/missing or inconsistent/)
  assert.throws(()=>append(build([a]),[a],[c]),/overlapping/)
})
test('new archive failing verification cannot alter the prior summary',()=>{
  const a=archive(1),b=archive(2),prior=build([a]);const damaged=structuredClone(b)
  damaged.recovered.manifest_sha256=digest(999)
  assert.throws(()=>append(prior,[a],[damaged]),/verification digest/)
})
