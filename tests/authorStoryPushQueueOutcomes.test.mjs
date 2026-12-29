import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'

// Execute actual worker with fake dependencies and a virtual timer; unlike a
// string-only test this checks batching, claim tokens, and result forwarding.
function workerHarness({ jobs, deliver }) {
  const src = readFileSync(new URL('../src/services/authorStoryPushQueue.service.js', import.meta.url), 'utf8')
    .replace("import { supabase } from '../config/supabase.js'", 'const { supabase } = deps')
    .replace("import { sendAuthorStoryPushSafely } from './authorStoryPush.service.js'", 'const { sendAuthorStoryPushSafely } = deps')
    .replace(/export function /g, 'function ')
  const clock = { at: 1_800_000_000_000, timers: [] }
  class ClockDate extends Date { static now() { return clock.at } }
  const timeout = (fn, delay) => {
    const item = { fn, at: clock.at + Number(delay), active: true, unref() {} }
    clock.timers.push(item)
    return item
  }
  let claims = 0, results = null
  const db = {
    async rpc(name, args) {
      if (name === 'claim_author_story_push_jobs') return { data: ++claims === 1 ? jobs : [], error: null }
      if (name === 'finish_author_story_push_jobs') { results = args.p_results; return { data: results.length, error: null } }
      throw Error('Unexpected RPC')
    },
    from() { return { delete() { return this }, in() { return this }, async lt() { return { error: null } } } },
  }
  const make = new Function('deps','setTimeout','clearTimeout','Date','console', `${src}\nreturn {startAuthorStoryPushQueue}`)
  const app = make({ supabase: db, sendAuthorStoryPushSafely: deliver }, timeout, x => { x.active = false }, ClockDate,
    { info() {}, error() {}, warn() {} })
  const flush = async () => { for(let i=0;i<50;i++) await Promise.resolve() }
  async function advance(delta) {
    const target = clock.at + delta
    for (let i=0;i<20;i++) {
      const item = clock.timers.filter(x=>x.active && x.at<=target).sort((a,b)=>a.at-b.at)[0]
      if (!item) break
      item.active=false; clock.at=item.at; item.fn(); await flush()
    }
    clock.at=target; await flush()
  }
  return { app, advance, get claims(){ return claims }, get results(){ return results } }
}

process.env.AUTHOR_STORY_PUSH_QUEUE_ENABLED = 'true'
process.env.ONESIGNAL_APP_ID = 'test-app'
process.env.ONESIGNAL_REST_API_KEY = 'test-key'

test('twelve real claimed jobs send in groups of three and preserve claim tokens', async () => {
  const jobs = Array.from({length:12},(_,i)=>({id:`job-${i}`,claim_token:`token-${i}`,payload:{id:`notification-${i}`},attempts:1}))
  let active=0, maxActive=0
  const h=workerHarness({jobs,deliver:async()=>{active++;maxActive=Math.max(maxActive,active);await Promise.resolve();active--;return true}})
  h.app.startAuthorStoryPushQueue();await h.advance(1000)
  assert.equal(h.results.length,12)
  assert.equal(maxActive,3)
  assert.deepEqual(h.results.map(x=>x.id), jobs.map(x=>x.id))
  assert.deepEqual(h.results.map(x=>x.claim_token), jobs.map(x=>x.claim_token))
  assert.ok(h.results.every(x=>x.outcome==='sent'))
  await h.advance(1200)
  assert.equal(h.claims,2)
})

test('false push is skipped and thrown provider failure is retried without marking as sent', async () => {
  const jobs = [
    {id:'a',claim_token:'t1',payload:{id:'ok'},attempts:1},
    {id:'b',claim_token:'t2',payload:{id:'disabled'},attempts:1},
    {id:'c',claim_token:'t3',payload:{id:'offline'},attempts:1},
  ]
  const h = workerHarness({jobs,deliver:async payload=>{
    if (payload.id==='offline') throw Error('OneSignal 503')
    return payload.id==='ok'
  }})
  h.app.startAuthorStoryPushQueue();await h.advance(1000)
  assert.deepEqual(h.results.map(x=>x.outcome), ['sent','skipped','retry'])
  assert.match(h.results[2].error,/OneSignal 503/)
  await h.advance(21_499)
  assert.equal(h.claims,1)
  await h.advance(1)
  assert.equal(h.claims,2)
})
