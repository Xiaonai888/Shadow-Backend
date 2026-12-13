import test from 'node:test'
import assert from 'node:assert/strict'

// Tests inject all I/O; no actual Supabase calls.
process.env.SUPABASE_URL ||= 'https://example.supabase.co'
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test-only-key'
const { refreshSystemUsageDailySummary } = await import('../src/services/systemUsageDailySummaryRefresh.service.js')
const { readSystemUsageDailySummaryIdentity } = await import('../src/services/systemUsageDailySummaryStore.service.js')
const { buildSystemUsageDailySummary } = await import('../src/services/systemUsageDailySummaryBuilder.service.js')
const day = '2026-12-12'
const sourceKind = 'observed_aggregates'
const start = Date.parse('2026-12-11T17:00:00.000Z')
const iso = ms => new Date(ms).toISOString()
const digest = n => n.toString(16).padStart(64, '0')
function archive(n, offset = n - 1) {
  const totals = { count: n * 10, bytes: n * 100, errors: 0 }
  const entry = { archive_key: digest(n), source_kind: sourceKind,
    window_from: iso(start + offset * 900000), window_to: iso(start + (offset + 1) * 900000),
    object_path: `archive-${n}`, manifest: { sha256: digest(n + 100) }, source_rows: 1,
    group_count: 1, totals, source_complete: false, coverage: { event_level_complete: false } }
  const recovered = { from: entry.window_from, to: entry.window_to, manifest_sha256: entry.manifest.sha256,
    summary: { complete_group_list: true, source_rows: 1, group_count: 1, totals,
      groups: [{ dimensions: { provider: 'supabase', feature: 'test' }, counters: totals }] } }
  return { entry, recovered }
}
const a = archive(1), b = archive(2)
const build = archives => buildSystemUsageDailySummary({ day, sourceKind, archives })
function fixture(archives, initial = null) {
  let saved = initial
  const calls = { list: 0, identity: 0, summary: 0, storage: 0, save: 0 }
  const deps = {
    listArchives: async ({ offset, limit }) => {
      calls.list++
      return { rows: archives.slice(offset, offset + limit).map(a => a.entry), total_archives: archives.length,
        next_offset: offset + limit < archives.length ? offset + limit : null }
    },
    readSummaryIdentity: async () => { calls.identity++; return saved },
    readSummary: async () => { calls.summary++; return saved },
    readArchive: async ({ path }) => { calls.storage++; return { recovered: archives.find(a => a.entry.object_path === path).recovered } },
    saveSummary: async summary => { calls.save++; saved = summary; return summary },
  }
  return { calls, deps, get saved() { return saved }, run: () => refreshSystemUsageDailySummary({ day, sourceKind }, deps) }
}
test('first build preserves existing verified totals and digest', async () => {
  const f = fixture([a, b]); const r = await f.run()
  assert.equal(r.status, 'saved'); assert.deepEqual(f.saved, build([a,b])); assert.equal(f.calls.storage, 2); assert.equal(f.calls.save, 1)
})
test('unchanged set after restart uses persisted identity and no Storage or writes', async () => {
  const f = fixture([b,a], build([a,b])); const r = await f.run()
  assert.equal(r.status, 'unchanged'); assert.equal(r.summary_sha256, f.saved.summary_sha256)
  assert.deepEqual(f.calls, { list: 1, identity: 1, summary: 0, storage: 0, save: 0 })
})
test('partial coverage does not force an unchanged archive set to rebuild', async () => {
  const f = fixture([a], build([a])); const r = await f.run()
  assert.equal(r.coverage.status, 'partial'); assert.equal(r.status, 'unchanged'); assert.equal(f.calls.storage, 0)
})
test('new archive appends only the new window, no duplicate totals', async () => {
  const f = fixture([a,b], build([a])); const r = await f.run()
  assert.equal(r.status, 'saved'); assert.equal(f.saved.totals.count, 30); assert.deepEqual(f.saved, build([a,b])); assert.equal(f.calls.storage, 1); assert.equal(f.calls.summary, 1)
})
test('missing prior key rejects before reading or overwriting', async () => {
  const f = fixture([b], build([a,b])); await assert.rejects(f.run(), /previously verified archive keys are missing/i)
  assert.equal(f.calls.storage, 0); assert.equal(f.calls.save, 0)
})
test('duplicate and overlapping index rows fail before downloads', async () => {
  for (const items of [[a,a],[a,archive(3,0)]]) {
    const f = fixture(items); await assert.rejects(f.run(), /duplicate or overlapping/); assert.equal(f.calls.storage, 0)
  }
})
test('invalid saved digest cannot silently bypass verification', async () => {
  const f = fixture([a], {...build([a]), archive_set_sha256: digest(999)})
  await assert.rejects(f.run(), /identity is invalid/); assert.equal(f.calls.storage, 0); assert.equal(f.calls.save, 0)
})
test('incomplete pagination fails closed', async () => {
  const f = fixture([a]); f.deps.listArchives = async () => ({ rows:[a.entry], total_archives: 2, next_offset:null })
  await assert.rejects(f.run(), /pagination is incomplete/); assert.equal(f.calls.storage, 0)
})
test('identity lookup omits heavy breakdown and validates scope', async () => {
  const filters = []; let columns, table
  const client = {from(name){table=name;return {select(value){columns=value;return this},eq(k,v){filters.push([k,v]);return this},async maybeSingle(){return {data:build([a]),error:null}}}}}
  await readSystemUsageDailySummaryIdentity({day,sourceKind,client})
  assert.equal(table,'system_usage_daily_summaries'); assert.ok(!columns.includes('breakdown')); assert.ok(!columns.includes('totals'))
  assert.deepEqual(filters,[['summary_date',day],['source_kind',sourceKind]])
})
test('empty index remains missing and does not write', async () => {
  const f = fixture([]); assert.equal((await f.run()).status,'missing'); assert.equal(f.calls.storage,0); assert.equal(f.calls.save,0)
})

test('stale full summary after identity read is rejected before downloading', async () => {
  const f = fixture([a,b], build([a])); f.deps.readSummary = async () => build([a,b])
  await assert.rejects(f.run(), /changed during refresh/); assert.equal(f.calls.storage,0); assert.equal(f.calls.save,0)
})
test('corrupted prior breakdown is not written or replaced with a full rebuild', async () => {
  const prior = build([a]); prior.breakdown[0].counters.count++
  const f = fixture([a,b], prior)
  await assert.rejects(f.run(), /reconcile/); assert.equal(f.calls.storage,1); assert.equal(f.calls.save,0)
})
