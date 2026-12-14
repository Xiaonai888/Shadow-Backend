import test from 'node:test'
import assert from 'node:assert/strict'
import { createSearchScoreCache, createScopedSearchIdCache } from '../src/services/sharedSearchCache.service.js'
import { scoreSmartSearchResult } from '../src/services/smartSearchCore.service.js'
import { prioritizeStoryTitleMatches, hasStrongStoryTitle } from '../src/services/storySearchCandidates.service.js'

const id = '4c80648d-092e-40d3-84cf-c1ab125d6b28'
const other = '4c80648d-092e-40d3-84cf-c1ab125d6b29'
const title = 'កម្មសិទ្ធិអាល់ដូស៍'
const query = 'កម្មសិទ្ធិអាលដូស៍'

test('score cache memoizes zero and positive scores without extending TTL', () => {
  let time=0, calls=0
  const get = createSearchScoreCache({now:()=>time, ttlMs:10, score:(_q,t)=>{calls++;return t==='x'?0:961}})
  assert.equal(get(query,'x'),0); assert.equal(get(query,title),961)
  time=9; assert.equal(get(query,'x'),0); assert.equal(get(query,title),961); assert.equal(calls,2)
  time=10; get(query,title); assert.equal(calls,3)
})
test('title rename, distinct query and LRU capacity cannot reuse wrong score', () => {
  let calls=0
  const get = createSearchScoreCache({maxKeys:2,score:(q,t)=>{calls++;return q.length+t.length}})
  get('a','old'); get('a','new'); get('a','old'); get('b','new'); assert.equal(calls,3)
  get('a','new'); assert.equal(calls,4)
})
test('score errors are not cached; long and nonstring inputs bypass cache', () => {
  let calls=0
  const get = createSearchScoreCache({score:()=>{calls++;if(calls===1)throw Error('test');return 3}})
  assert.throws(()=>get('q','t')); assert.equal(get('q','t'),3); assert.equal(get('q','t'),3)
  get('x'.repeat(121),'t');get('x'.repeat(121),'t');get('q',undefined);get('q',undefined)
  assert.equal(calls,6)
})
test('memoized score equals core score in five languages and for typo/space', () => {
  const get = createSearchScoreCache({score:(q,t)=>scoreSmartSearchResult(q,[t])})
  for(const [q,t] of [[query,title],['កម្មសិទ្ធិ អាល់ដូស៍',title],['romnace','romance'],['魔法世界','魔法世界'],['物語','物語'],['사랑','사랑'],['xyz',title]]) {
    assert.equal(get(q,t),scoreSmartSearchResult(q,[t])); assert.equal(get(q,t),scoreSmartSearchResult(q,[t]))
  }
  assert.equal(hasStrongStoryTitle(query,[{id,title}]),true)
  assert.equal(prioritizeStoryTitleMatches(query,[{id:other,title:'Unrelated'},{id,title}])[0].id,id)
})
test('scoped ID cache deduplicates pending requests, protects returned arrays and scopes', async () => {
  let calls=0
  const get=createScopedSearchIdCache()
  const args={keyword:query,scope:['genre','Khmer',false],loadIds:async()=>{calls++;return [id,id,'invalid']}}
  const [a,b]=await Promise.all([get(args),get(args)])
  assert.deepEqual(a,[id]);assert.deepEqual(b,[id]);a.push(other)
  assert.deepEqual(await get(args),[id]);assert.equal(calls,1)
  await get({...args,scope:['genre','Khmer',true]});assert.equal(calls,2)
})
test('ID cache expiry, empty results and errors are handled correctly', async () => {
  let time=0,calls=0
  const get=createScopedSearchIdCache({now:()=>time,ttlMs:10})
  const args={keyword:query,scope:['story'],loadIds:async()=>{calls++;if(calls===1)throw Error('db');return []}}
  await assert.rejects(get(args));assert.deepEqual(await get(args),[]);await get(args);assert.equal(calls,2)
  time=10;await get(args);assert.equal(calls,3)
})
test('pending overload is bounded and not cached as a real miss', async () => {
  const get=createScopedSearchIdCache({maxPending:1})
  let release
  const a=get({keyword:'a',scope:[],loadIds:()=>new Promise(resolve=>{release=resolve})})
  await Promise.resolve()
  assert.deepEqual(await get({keyword:'b',scope:[],loadIds:()=>assert.fail('overload')}),[])
  release([id]);await a
  assert.deepEqual(await get({keyword:'b',scope:[],loadIds:async()=>[other]}),[other])
})
test('ID capacity and LRU are bounded', async () => {
  let calls=0
  const get=createScopedSearchIdCache({maxKeys:1,maxIds:1})
  const args={keyword:'a',scope:[],loadIds:async()=>{calls++;return [id,other]}}
  assert.deepEqual(await get(args),[id]);await get({...args,keyword:'b'});await get(args);assert.equal(calls,3)
})
