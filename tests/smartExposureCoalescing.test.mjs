import { test } from 'node:test'
import assert from 'node:assert/strict'

// Use only local mock responses. No network or real database calls.
process.env.SUPABASE_URL ||= 'https://example.supabase.co'
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'local-test-only'
const { supabase } = await import('../src/config/supabase.js')
const { readSmartAdRecentHistory, invalidateSmartAdRecentHistory } = await import('../src/services/smartAdRecentHistory.service.js')
const { readSmartPdfRecentExposure, readSmartPdfExposureTotals, recordSmartPdfEvents, invalidateSmartPdfExposure } = await import('../src/services/smartPdfExposure.service.js')
const { currentSmartPdfCampaignWindow } = await import('../src/services/smartPdfCampaign.service.js')
const A = 'a'.repeat(64), B = 'b'.repeat(64)
const P = '00000000-0000-4000-8000-000000000001', Q = '00000000-0000-4000-8000-000000000002'
const now = Date.parse('2026-12-16T04:00:00Z')
const seenAt = new Date(now - 1000).toISOString()
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r }); return { resolve, promise } }
function mockDb(handler) {
  return { from(table) {
    const query = { table, filters: {}, ids: [] }
    const chain = {
      select(columns) { query.columns = columns; return this },
      eq(key, value) { query.filters[key] = value; return this },
      gte() { return this }, order() { return this },
      limit(limit) { query.limit = limit; return this },
      in(key, ids) { query.ids = ids; return this },
      then(resolve, reject) { return Promise.resolve().then(() => handler(query)).then(resolve, reject) },
    }
    return chain
  } }
}
async function withPdfMock(handler, run) {
  const from = supabase.from, rpc = supabase.rpc
  invalidateSmartPdfExposure()
  supabase.from = mockDb(handler).from
  supabase.rpc = async (name) => { assert.equal(name, 'smart_pdf_record_events_v1'); return { data: [{accepted_count:1,new_impressions:1,new_clicks:0}], error:null } }
  try { await run() } finally { supabase.from = from; supabase.rpc = rpc; invalidateSmartPdfExposure() }
}

test('Smart Ad recent history coalesces same reader and isolates readers and DBs', async () => {
  let calls = 0
  const db = mockDb(q => { calls++; assert.equal(q.table, 'smart_ad_reader_exposure'); assert.equal(q.limit, 3000); return { data:[{story_id:q.filters.reader_hash === A ? P : Q,first_seen_at:seenAt}],error:null } })
  const [x,y,z] = await Promise.all([readSmartAdRecentHistory(A,{db,now}),readSmartAdRecentHistory(A,{db,now}),readSmartAdRecentHistory(B,{db,now})])
  assert.equal(calls,2); assert.ok(x.has(P) && y.has(P) && z.has(Q)); x.clear(); assert.ok(y.has(P))
  const other = mockDb(() => ({data:[],error:null}))
  assert.equal((await readSmartAdRecentHistory(A,{db:other,now})).size,0)
  invalidateSmartAdRecentHistory(A,{db}); await readSmartAdRecentHistory(A,{db,now}); assert.equal(calls,3)
})
test('Smart PDF recent reads deduplicate, return independent maps and keep reader isolation', async () => {
  let calls=0
  await withPdfMock(q => { calls++; assert.equal(q.table,'smart_pdf_reader_exposure'); return {data:[{product_id:q.filters.reader_hash===A?P:Q,last_seen_at:seenAt}],error:null} }, async () => {
    const [x,y,z]=await Promise.all([readSmartPdfRecentExposure(A,{now}),readSmartPdfRecentExposure(A,{now}),readSmartPdfRecentExposure(B,{now})])
    assert.equal(calls,2); x.clear(); assert.ok(y.has(P)&&z.has(Q))
  })
})
test('Smart PDF exposure totals coalesce overlapping product IDs and preserve missing zero rows', async () => {
  const queried=[]
  await withPdfMock(q => { queried.push(...q.ids); return {data:q.ids.includes(P)?[{product_id:P,impressions:7,clicks:2}]:[],error:null} },async()=>{
    const [a,b]=await Promise.all([readSmartPdfExposureTotals([P,Q],{now}),readSmartPdfExposureTotals([Q,P],{now})])
    assert.deepEqual(queried.sort(),[P,Q]); assert.deepEqual(a[P],{impressions:7,clicks:2}); assert.deepEqual(b[Q],{impressions:0,clicks:0})
    a[P].impressions=999; assert.equal((await readSmartPdfExposureTotals([P],{now}))[P].impressions,7)
  })
})
test('Smart PDF event invalidates both recent and total reads; old load cannot overwrite new data', async () => {
  const gate=deferred(); let totals=0, recent=0
  await withPdfMock(q => {
    if(q.table==='smart_pdf_reader_exposure'){recent++;return {data:[],error:null}}
    totals++; if(totals===1)return gate.promise
    return {data:[{product_id:P,impressions:2,clicks:0}],error:null}
  },async()=>{
    await readSmartPdfRecentExposure(A,{now})
    const old=readSmartPdfExposureTotals([P],{now}); await Promise.resolve(); await Promise.resolve(); await Promise.resolve()
    assert.equal(totals,1)
    const result=await recordSmartPdfEvents({readerHash:A,placement:'stories',eventType:'impression',productIds:[P],rotationKey:currentSmartPdfCampaignWindow(now).rotation_key,now})
    assert.equal(result.new_impressions,1)
    await readSmartPdfRecentExposure(A,{now}); assert.equal(recent,2)
    assert.equal((await readSmartPdfExposureTotals([P],{now}))[P].impressions,2)
    gate.resolve({data:[{product_id:P,impressions:1,clicks:0}],error:null}); await old
    assert.equal((await readSmartPdfExposureTotals([P],{now}))[P].impressions,2); assert.equal(totals,2)
  })
})
test('injected PDF database remains uncached as before', async()=>{
  let calls=0; const db=mockDb(()=>{calls++;return {data:[],error:null}})
  await readSmartPdfExposureTotals([P],{db,now}); await readSmartPdfExposureTotals([P],{db,now}); assert.equal(calls,2)
})
