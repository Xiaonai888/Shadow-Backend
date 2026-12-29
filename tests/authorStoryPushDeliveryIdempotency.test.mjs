import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const source = readFileSync(new URL('../src/services/authorStoryPush.service.js', import.meta.url), 'utf8')
  .replace("import { createHash } from 'node:crypto'", 'const { createHash } = deps')
  .replace("import { markRequestDiagnostic } from './trafficDiagnostic.service.js'", 'const markRequestDiagnostic = deps.markRequestDiagnostic')
  .replace(/export async function /g, 'async function ')
const make = new Function('deps','fetch','process','console', `${source}\nreturn {sendAuthorStoryPushSafely}`)

function fixture(reply) {
  const requests = []
  const fetchMock = async (url, options = {}) => {
    requests.push({ url, options })
    return reply(url, options)
  }
  const env = { env: { ONESIGNAL_APP_ID: `test-${Date.now()}-${Math.random()}`, ONESIGNAL_REST_API_KEY: 'fake-key' } }
  const app = make({createHash,markRequestDiagnostic(){}},fetchMock,env,{warn(){},error(){}})
  return { app, requests }
}
const enabledUser = id => ({ identity: { external_id: id }, properties: { tags: {
  author_story_push:'true', author_story_push_comment:'true', author_story_push_unlock:'true', author_story_push_gift:'true'
}}})
const response = (status, body) => ({ok: status>=200&&status<300,status,json:async()=>body})

test('OneSignal delivers the same notification ID with identical idempotency key and single warm lookup', async () => {
  const f=fixture((url, opts)=>url.includes('/users/by/external_id/')
    ? response(200,enabledUser('author-1'))
    : response(200,{id:'provider-accepted'}))
  const notification={id:'notif-abc',author_user_id:'author-1',type:'comment',title:'Hello',message:'Update',target_url:'/author/notifications'}
  assert.equal(await f.app.sendAuthorStoryPushSafely(notification,{throwOnFailure:true}),true)
  assert.equal(await f.app.sendAuthorStoryPushSafely(notification,{throwOnFailure:true}),true)
  const posts=f.requests.filter(r=>r.options.method==='POST')
  assert.equal(posts.length,2)
  assert.equal(f.requests.length,3)
  const keys=posts.map(r=>JSON.parse(r.options.body).idempotency_key)
  assert.equal(keys[0],keys[1])
  assert.match(keys[0],/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
})

test('OneSignal 404 is cached and causes skipped delivery; missing subscription is never sent', async () => {
  const f=fixture(()=>response(404,{}))
  const n={id:'absent',author_user_id:'nobody',type:'comment'}
  assert.equal(await f.app.sendAuthorStoryPushSafely(n,{throwOnFailure:true}),false)
  assert.equal(await f.app.sendAuthorStoryPushSafely(n,{throwOnFailure:true}),false)
  assert.equal(f.requests.length,1)
})

test('OneSignal lookup 503 propagates to retry and does not cache the provider failure as a skip', async () => {
  const f=fixture(()=>response(503,{}))
  const n={id:'retry',author_user_id:'author-3',type:'comment'}
  await assert.rejects(f.app.sendAuthorStoryPushSafely(n,{throwOnFailure:true}),/503/)
  await assert.rejects(f.app.sendAuthorStoryPushSafely(n,{throwOnFailure:true}),/503/)
  assert.equal(f.requests.length,2)
})

test('OneSignal notification with no subscribed recipients returns a safe skip', async () => {
  const f=fixture((url)=>url.includes('/users/by/external_id/')
    ? response(200,enabledUser('author-4'))
    : response(200,{errors:['No subscribed recipients']}))
  assert.equal(await f.app.sendAuthorStoryPushSafely({id:'n',author_user_id:'author-4',type:'comment'},{throwOnFailure:true}),false)
})
