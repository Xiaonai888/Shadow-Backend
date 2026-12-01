import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

let sequence = 0
async function load(path, db) {
  const key = `__step36Mock${++sequence}`
  globalThis[key] = db
  const source = (await readFile(new URL(path, import.meta.url), 'utf8'))
    .replace("import { supabase } from '../config/supabase.js'", `const supabase = globalThis.${key}`)
  try {
    return await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)
  } finally {
    delete globalThis[key]
  }
}

function event(id, extra = {}) {
  return { id, is_published: true, starts_at: '2000-01-01T00:00:00Z', ends_at: '2099-01-01T00:00:00Z', ...extra }
}

function eventDb(handler) {
  let calls = 0
  return {
    get calls() { return calls },
    from() {
      const chain = { select: () => chain, eq: () => chain, gt: () => chain, order: () => chain,
        then(resolve, reject) { return Promise.resolve().then(() => handler(++calls)).then(resolve, reject) } }
      return chain
    },
  }
}

test('events retain filtering and coalesce concurrent reads', async () => {
  const db = eventDb(() => ({ data: [event('live'), event('future', { starts_at: '2098-01-01T00:00:00Z' }), event('ended', { ends_at: '2001-01-01T00:00:00Z' }), event('draft', { is_published: false })] }))
  const mod = await load('../src/services/publicEventsCache.service.js', db)
  const [a,b] = await Promise.all([mod.getActivePublicEvents(),mod.getActivePublicEvents()])
  assert.deepEqual(a.map(x=>x.id),['live'])
  assert.deepEqual(a,b)
  assert.deepEqual(await mod.getActivePublicEvents(),a)
  assert.equal(db.calls,1)
})

test('invalidation during a request makes all waiters use new data', async () => {
  let release, started
  const startedPromise = new Promise(resolve => { started = resolve })
  const db = eventDb(n => n===1 ? new Promise(resolve => { release=resolve; started() }) : { data: [event('new')] })
  const mod = await load('../src/services/publicEventsCache.service.js', db)
  const a=mod.getActivePublicEvents(), b=mod.getActivePublicEvents()
  await startedPromise
  mod.invalidatePublicEventsCache()
  const c=await mod.getActivePublicEvents()
  release({data:[event('old')]})
  assert.deepEqual(c.map(x=>x.id),['new'])
  for(const rows of await Promise.all([a,b])) assert.deepEqual(rows.map(x=>x.id),['new'])
  assert.equal(db.calls,2)
})

test('oversized event lists return without retention', async () => {
  const db=eventDb(()=>({data:[event('large',{description:'x'.repeat(2*1024*1024)})]}))
  const mod=await load('../src/services/publicEventsCache.service.js',db)
  assert.equal((await mod.getActivePublicEvents()).length,1)
  await mod.getActivePublicEvents()
  assert.equal(db.calls,2)
})

test('failed event read is not cached', async () => {
  const db=eventDb(n=>n===1?{error:new Error('test error')}:{data:[event('ok')]})
  const mod=await load('../src/services/publicEventsCache.service.js',db)
  await assert.rejects(mod.getActivePublicEvents(),/test error/)
  assert.equal((await mod.getActivePublicEvents())[0].id,'ok')
})

function response() {return {code:0,body:null,status(n){this.code=n;return this},json(body){this.body=body;return this}}}
const campaign={id:'campaign',title:'Vote'}

test('monthly vote snapshot preserves rank, design and announcement time filters',async()=>{
  let calls=0
  const db={rpc:async(name,params)=>{calls++;assert.equal(name,'shadow_monthly_vote_active_snapshot_v1');assert.ok(params.p_at);return {data:{campaign,design:{hero_title:'Vote now'},candidates:[{id:'s1',candidate_type:'story',vote_count:5},{id:'a1',candidate_type:'author',vote_count:4},{id:'s2',candidate_type:'story',vote_count:3}],announcements:[{id:'now'},{id:'ended',ends_at:'2000-01-01T00:00:00Z'},{id:'future',starts_at:'2099-01-01T00:00:00Z'}]}}}}
  const mod=await load('../src/controllers/monthlyVote.controller.js',db), res=response()
  await mod.getActiveMonthlyVote({},res)
  assert.equal(res.code,200);assert.equal(calls,1)
  assert.deepEqual(res.body.candidates.story.map(x=>[x.id,x.rank]),[['s1',1],['s2',2]])
  assert.equal(res.body.candidates.author[0].rank,1)
  assert.equal(res.body.design.hero_title,'Vote now');assert.deepEqual(res.body.announcements.map(x=>x.id),['now'])
})

test('monthly vote empty snapshot preserves response',async()=>{
  const mod=await load('../src/controllers/monthlyVote.controller.js',{rpc:async()=>({data:{campaign:null,design:null,candidates:[],announcements:[]}})})
  const res=response();await mod.getActiveMonthlyVote({},res)
  assert.equal(res.code,200);assert.deepEqual(res.body,{ok:true,campaign:null,design:null,announcements:[],candidates:{story:[],author:[]}})
})

test('monthly vote invalid snapshot fails safely',async()=>{
  const mod=await load('../src/controllers/monthlyVote.controller.js',{rpc:async()=>({data:{campaign}})})
  const res=response();await mod.getActiveMonthlyVote({},res)
  assert.equal(res.code,500);assert.equal(res.body.ok,false)
})
