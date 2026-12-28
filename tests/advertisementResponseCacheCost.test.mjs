import test from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import {
  cacheAdminAdvertisementResponse, cacheAdvertisementResponse,
  invalidateAdvertisementResponseCache,
} from '../src/services/advertisementsResponseCache.service.js'

function request(path = '/api/advertisements/admin/opening-rotation', token = 'one') {
  return { method: 'GET', originalUrl: path, url: path, headers: { authorization: `Bearer ${token}` },
    admin: { id: token }, query: { placement: 'opening' } }
}
function run(middleware, req, origin) {
  return new Promise((resolve, reject) => {
    const res = new EventEmitter()
    res.statusCode = 200
    res.headersSent = false
    res.writableEnded = false
    res.destroyed = false
    res.headers = {}
    res.setHeader = (key, value) => { res.headers[key] = value; return res }
    res.getHeader = key => res.headers[key]
    res.status = code => { res.statusCode = code; return res }
    res.json = body => {
      res.headersSent = true
      res.writableEnded = true
      res.emit('finish')
      resolve({ body, headers: res.headers, status: res.statusCode })
      return res
    }
    try {
      middleware(req, res, () => Promise.resolve().then(() => origin(req, res)).catch(reject))
    } catch (error) { reject(error) }
  })
}
const delay = ms => new Promise(resolve => setTimeout(resolve, ms))

test('ten simultaneous authenticated admin GETs share one origin call', async () => {
  invalidateAdvertisementResponseCache()
  let calls = 0
  const origin = async (_req, res) => { calls++; await delay(5); res.json({ok:true, value:42}) }
  const results = await Promise.all(Array.from({length:10}, () => run(cacheAdminAdvertisementResponse, request(), origin)))
  assert.equal(calls, 1)
  assert.ok(results.every(x => x.body.value === 42))
  assert.equal(results.filter(x => x.headers['X-Shadow-Admin-Advertisement-Cache'] === 'WAIT').length,9)
  assert.equal((await run(cacheAdminAdvertisementResponse, request(), origin)).headers['X-Shadow-Admin-Advertisement-Cache'], 'HIT')
  assert.equal(calls, 1)
})

test('different admin bearer tokens do not share cache or in-flight responses', async () => {
  invalidateAdvertisementResponseCache()
  let calls = 0
  const origin = async (req,res) => { calls++; await delay(3); res.json({ok:true, owner:req.admin.id}) }
  const [a,b] = await Promise.all([
    run(cacheAdminAdvertisementResponse, request('/x','admin-a'), origin),
    run(cacheAdminAdvertisementResponse, request('/x','admin-b'), origin),
  ])
  assert.equal(calls,2)
  assert.equal(a.body.owner,'admin-a')
  assert.equal(b.body.owner,'admin-b')
  assert.equal((await run(cacheAdminAdvertisementResponse,request('/x','admin-a'),origin)).body.owner,'admin-a')
  assert.equal(calls,2)
})

test('unauthenticated or missing bearer token bypasses admin cache', async () => {
  invalidateAdvertisementResponseCache()
  let calls = 0
  const origin = (_req,res) => { calls++; res.json({ok:true}) }
  const noAdmin = request(); delete noAdmin.admin
  const noBearer = request(); delete noBearer.headers.authorization
  await run(cacheAdminAdvertisementResponse,noAdmin,origin)
  await run(cacheAdminAdvertisementResponse,noAdmin,origin)
  await run(cacheAdminAdvertisementResponse,noBearer,origin)
  assert.equal(calls,3)
})

test('admin cache uses LRU eviction instead of clearing all 100 entries', async () => {
  invalidateAdvertisementResponseCache()
  let calls = 0
  const origin = (req,res) => { calls++; res.json({ok:true,path:req.originalUrl}) }
  for (let i=0;i<100;i++) await run(cacheAdminAdvertisementResponse,request(`/admin/${i}`),origin)
  await run(cacheAdminAdvertisementResponse,request('/admin/0'),origin)
  await run(cacheAdminAdvertisementResponse,request('/admin/100'),origin)
  assert.equal((await run(cacheAdminAdvertisementResponse,request('/admin/0'),origin)).headers['X-Shadow-Admin-Advertisement-Cache'],'HIT')
  assert.equal((await run(cacheAdminAdvertisementResponse,request('/admin/1'),origin)).headers['X-Shadow-Admin-Advertisement-Cache'],'MISS')
  assert.equal(calls,102)
})

test('invalidation prevents a waiting admin request from receiving an old response', async () => {
  invalidateAdvertisementResponseCache()
  let release
  const gate = new Promise(resolve=>{release=resolve})
  let calls=0
  const origin = async (_req,res) => {const attempt=++calls;if(attempt===1) await gate;res.json({ok:true,attempt})}
  const first=run(cacheAdminAdvertisementResponse,request(),origin)
  const waiting=run(cacheAdminAdvertisementResponse,request(),origin)
  await Promise.resolve(); await Promise.resolve()
  invalidateAdvertisementResponseCache()
  release()
  const [a,b]=await Promise.all([first,waiting])
  assert.equal(a.body.attempt,1)
  assert.equal(b.body.attempt,2)
  assert.equal(calls,2)
  assert.equal((await run(cacheAdminAdvertisementResponse,request(),origin)).body.attempt,2)
})

test('large admin responses are not cached', async () => {
  invalidateAdvertisementResponseCache()
  let calls=0
  const origin=(_req,res)=>{calls++;res.json({ok:true,payload:'x'.repeat(300000)})}
  await run(cacheAdminAdvertisementResponse,request(),origin)
  await run(cacheAdminAdvertisementResponse,request(),origin)
  assert.equal(calls,2)
})

test('public advertisement cache still serves hits and respects mutation invalidation', async () => {
  invalidateAdvertisementResponseCache()
  let calls=0
  const origin=(_req,res)=>{calls++;res.json({ok:true,placement:'opening'})}
  const req={method:'GET',query:{placement:'opening'}}
  await run(cacheAdvertisementResponse,req,origin)
  assert.equal((await run(cacheAdvertisementResponse,req,origin)).headers['X-Shadow-Advertisement-Cache'],'HIT')
  invalidateAdvertisementResponseCache('opening')
  await run(cacheAdvertisementResponse,req,origin)
  assert.equal(calls,2)
})
