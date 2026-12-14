import test from 'node:test'
import assert from 'node:assert/strict'
import { createGenreTitleIdResolver, genreTitleIdFilter } from '../src/services/genreSearchTitleIds.service.js'
const title = 'កម្មសិទ្ធិអាល់ដូស៍'
const keyword = 'កម្មសិទ្ធិអាលដូស៍'
const id = '4c80648d-092e-40d3-84cf-c1ab125d6b28'
const other = '4c80648d-092e-40d3-84cf-c1ab125d6b29'
const row = { id, title }
const scope = ['Khmer','novel','Romance','',false]

test('uses shared scoring, discards unrelated titles, deduplicates IDs', async () => {
  const resolve = createGenreTitleIdResolver()
  const ids = await resolve({ keyword, scope, loadRows: async filter => {
    assert.match(filter, /^title\.ilike\./)
    return [row, row, { id: other, title: 'A completely unrelated story' }]
  } })
  assert.deepEqual(ids,[id])
})
test('short queries do not load candidates', async () => {
  const resolve = createGenreTitleIdResolver()
  assert.deepEqual(await resolve({ keyword:'a',scope,loadRows:()=>assert.fail('unexpected load') }),[])
})
test('cache and concurrent deduplication, expiry', async () => {
  let calls = 0, time = 0
  const resolve = createGenreTitleIdResolver({ now:()=>time, ttlMs:30 })
  const args = {keyword,scope,loadRows:async()=>{calls++;return [row]}}
  assert.deepEqual(await Promise.all([resolve(args),resolve(args)]),[[id],[id]])
  await resolve(args); assert.equal(calls,1)
  time=31; await resolve(args); assert.equal(calls,2)
})
test('scope isolation and empty result caching', async () => {
  let calls=0
  const resolve=createGenreTitleIdResolver()
  const args={keyword,scope,loadRows:async()=>{calls++;return []}}
  await resolve(args);await resolve(args);await resolve({...args,scope:[...scope,true]})
  assert.equal(calls,2)
})
test('errors are not cached and permit retry', async () => {
  const resolve=createGenreTitleIdResolver()
  await assert.rejects(resolve({keyword,scope,loadRows:async()=>{throw Error('DB error')}}))
  assert.deepEqual(await resolve({keyword,scope,loadRows:async()=>[row]}),[id])
})
test('ID filters reject injected values and remain bounded', () => {
  assert.equal(genreTitleIdFilter([id,id,'x),status.eq.published']),`id.in.(${id})`)
  assert.equal(genreTitleIdFilter(['invalid']),'')
  const ids=Array.from({length:100},(_,i)=>`00000000-0000-0000-0000-${String(i).padStart(12,'0')}`)
  assert.equal(genreTitleIdFilter(ids).slice(7,-1).split(',').length,80)
})
test('cache capacity is bounded', async () => {
  const resolve=createGenreTitleIdResolver({maxKeys:1});let calls=0
  const args={keyword,scope,loadRows:async()=>{calls++;return [row]}}
  await resolve(args);await resolve({...args,scope:['other']});await resolve(args)
  assert.equal(calls,3)
})
