import test from 'node:test'
import assert from 'node:assert/strict'
import { SEO_SOURCE_RPC, validateSeoSourceRequest, validateSeoSourceRecord } from '../src/services/seo/seoSourcePolicy.service.js'
import { validateSeoSourcePage } from '../src/services/seo/seoSourcePage.service.js'
import { createSeoCatalogSource } from '../src/services/seo/seoCatalogSource.service.js'
const id = n => `00000000-0000-0000-0000-${String(n).padStart(12,'0')}`
const row = n => ({ id:id(n), title:`Story ${n}`, language:'km', eligible:true })
const full = { mode:'full', from:0, through:null, cursor:null, limit:2 }
const inc = { ...full, mode:'incremental', from:3 }
const page = (items, overrides={}) => ({ through:10, items, complete:true, nextCursor:null, ...overrides })
const upsert = (n, revision) => ({ id:id(n), revision, kind:'upsert', record:row(n) })
const remove = (n, revision) => ({ id:id(n), revision, kind:'remove' })
function fakeClient(response) {
  const calls=[]
  return { calls, rpc(name, args) { calls.push({name,args}); return { abortSignal(signal) { assert.ok(signal instanceof AbortSignal); return Promise.resolve(response) } } } }
}
test('request bounds, invalid revision, invalid mode and cursor are rejected', () => {
  assert.deepEqual(validateSeoSourceRequest(full), full)
  for (const bad of [{limit:501},{limit:0},{limit:1.5},{from:-1},{mode:'all'},{through:3},{cursor:id(1)},{extra:true}]) assert.throws(()=>validateSeoSourceRequest({...full,...bad}))
  assert.throws(()=>validateSeoSourceRequest({...inc,through:10,cursor:'03'}))
  assert.throws(()=>validateSeoSourceRequest({...inc,through:10,cursor:'10'}))
})
test('source record admits only approved minimal data and supports five languages', () => {
  for (const language of ['km','en','zh','ko','ja']) assert.equal(validateSeoSourceRecord({...row(1),language}).language, language)
  for (const bad of [{eligible:false},{description:'secret'},{cover_url:'url'},{title:'\u0000bad'},{title:' '},{title:'a'.repeat(501)},{language:'th'},{id:'invalid'}]) assert.throws(()=>validateSeoSourceRecord({...row(1),...bad}))
})
test('full page accepts sorted rows and exact continuation', () => {
  const first=validateSeoSourcePage(full,page([row(1),row(2)],{complete:false,nextCursor:id(2)}))
  assert.equal(first.nextCursor,id(2))
  const next=validateSeoSourcePage({...full,through:10,cursor:id(2)},page([row(3)]))
  assert.equal(next.items.length,1)
})
test('full pages reject duplicates, out of order rows and changed revisions', () => {
  for(const items of [[row(2),row(1)],[row(1),row(1)],[row(1),row(2),row(3)]]) assert.throws(()=>validateSeoSourcePage(full,page(items)))
  assert.throws(()=>validateSeoSourcePage({...full,through:10,cursor:id(2)},page([row(3)],{through:11})))
  assert.throws(()=>validateSeoSourcePage({...full,through:10,cursor:id(2)},page([row(2)])))
})
test('invalid incomplete or falsely continued pages fail closed', () => {
  for (const p of [page([],{complete:false,nextCursor:id(1)}),page([row(1)],{complete:false,nextCursor:id(1)}),page([row(1),row(2)],{complete:false,nextCursor:id(1)}),page([],{nextCursor:id(1)}),page([],{private:true})]) assert.throws(()=>validateSeoSourcePage(full,p))
})
test('incremental source preserves ordered upsert and removal events', () => {
  const p=validateSeoSourcePage(inc,page([upsert(1,4),remove(1,6)],{complete:false,nextCursor:'6'}))
  assert.equal(p.items[1].kind,'remove')
  assert.equal(validateSeoSourcePage({...inc,through:10,cursor:'6'},page([upsert(2,9)])).items[0].revision,9)
})
test('incremental source rejects duplicate/outside revisions and mismatched IDs', () => {
  for(const items of [[upsert(1,3)],[remove(1,11)],[remove(1,5),remove(2,5)],[{...upsert(1,5),record:row(2)}],[{...remove(1,5),record:row(1)}]]) assert.throws(()=>validateSeoSourcePage(inc,page(items)))
})
test('RPC adapter calls one bounded private RPC without forwarding arbitrary keys', async () => {
  const db=fakeClient({data:page([row(1)]),error:null})
  const source=createSeoCatalogSource(db)
  assert.equal(db.calls.length,0)
  const result=await source.readPage(full)
  assert.equal(result.items[0].title,'Story 1')
  assert.deepEqual(db.calls,[{name:SEO_SOURCE_RPC,args:{p_mode:'full',p_from:0,p_through:null,p_cursor:null,p_limit:2}}])
})
test('RPC failure has no retry, no public fallback and no raw error leak', async () => {
  const db=fakeClient({data:null,error:{message:'private credentials or data'}})
  const source=createSeoCatalogSource(db)
  await assert.rejects(source.readPage(full),{code:'SEO_SOURCE_UNAVAILABLE',message:'SEO_SOURCE_UNAVAILABLE'})
  assert.equal(db.calls.length,1)
  await assert.rejects(source.readPage({...full,limit:501}),{code:'SEO_SOURCE_REQUEST_INVALID'})
  assert.equal(db.calls.length,1)
})
test('one active page per source; busy request does not call RPC; released after completion', async () => {
  let release; let calls=0
  const source=createSeoCatalogSource({rpc(){calls++;return {abortSignal(){return new Promise(resolve=>{release=resolve})}}}})
  const pending=source.readPage(full)
  await assert.rejects(source.readPage(full),{code:'SEO_SOURCE_BUSY'})
  assert.equal(calls,1)
  release({data:page([]),error:null}); await pending
  const second=source.readPage(full)
  assert.equal(calls,2); release({data:page([]),error:null}); await second
})
test('transport lacking abort support and malformed result are rejected', async()=>{
  await assert.rejects(createSeoCatalogSource({rpc:()=>({})}).readPage(full),{code:'SEO_SOURCE_TRANSPORT_INVALID'})
  await assert.rejects(createSeoCatalogSource(fakeClient({data:page([ {...row(1),description:'private'} ])})).readPage(full),{code:'SEO_SOURCE_RECORD_INVALID'})
})
