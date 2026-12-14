import test from 'node:test'
import assert from 'node:assert/strict'
import { createSystemUsageHistoryCache } from '../src/services/systemUsageHistoryCache.service.js'

const base = Date.parse('2026-12-14T08:00:00Z')
const iso = n => new Date(n).toISOString()
const old = {from:iso(base-86400000),to:iso(base-3600000)}
const live = {from:old.from,to:iso(base)}
const deferred = () => { let resolve, reject; const promise = new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject} }
function fixture(options={}) {
  let clock=base, calls=0
  const get=createSystemUsageHistoryCache({now:()=>clock,load:async args=>({range:args,coverage:{partial:false},rows:[{count:++calls}],error_diagnostics:[{code:'TEST'}]}),...options})
  return {get,calls:()=>calls,advance:n=>{clock+=n}}
}
test('same range reuses full history and preserves diagnostics',async()=>{
  const f=fixture();const first=await f.get(old);assert.deepEqual(await f.get(old),first);assert.equal(f.calls(),1);assert.deepEqual(first.error_diagnostics,[{code:'TEST'}])
})
test('equivalent offsets canonicalize without rounding',async()=>{
  const f=fixture();await f.get(old);await f.get({from:'2026-12-13T15:00:00+07:00',to:'2026-12-14T14:00:00+07:00'});assert.equal(f.calls(),1)
  await f.get({...old,to:iso(Date.parse(old.to)+1)});assert.equal(f.calls(),2)
})
test('in-flight identical queries share one load and isolated results',async()=>{
  let calls=0;const d=deferred();const get=createSystemUsageHistoryCache({now:()=>base,load:async()=>{calls++;return d.promise}})
  const a=get(old),b=get(old);d.resolve({rows:[{count:12}]});const [x,y]=await Promise.all([a,b]);x.rows[0].count=99;assert.equal(y.rows[0].count,12);assert.equal((await get(old)).rows[0].count,12);assert.equal(calls,1)
})
test('live expires after five seconds; historical after sixty',async()=>{
  const f=fixture();await f.get(live);await f.get(old);f.advance(4999);await f.get(live);assert.equal(f.calls(),2);f.advance(1);await f.get(live);await f.get(old);assert.equal(f.calls(),3);f.advance(55000);await f.get(old);assert.equal(f.calls(),4)
})
test('partial results are cached only briefly',async()=>{
  let calls=0;const f=fixture({load:async()=>({coverage:{partial:true},n:++calls})});await f.get(old);f.advance(5000);await f.get(old);assert.equal(calls,2)
})
test('failed queries are not cached, including shared pending errors',async()=>{
  let calls=0;const get=createSystemUsageHistoryCache({now:()=>base,load:async()=>{if(++calls===1)throw Error('database');return {ok:true}}});const a=get(old),b=get(old);await Promise.all([assert.rejects(a,/database/),assert.rejects(b,/database/)]);assert.equal(calls,1);assert.deepEqual(await get(old),{ok:true});assert.equal(calls,2)
})
test('cache hits cannot be mutated by callers',async()=>{
  const f=fixture();const a=await f.get(old);a.rows[0].count=9;const b=await f.get(old);assert.equal(b.rows[0].count,1);b.rows.length=0;assert.equal((await f.get(old)).rows.length,1)
})
test('entry count uses least recently used eviction',async()=>{
  const f=fixture({maxEntries:2});const b={...old,to:iso(base-7200000)},c={...old,to:iso(base-10800000)};await f.get(old);await f.get(b);await f.get(old);await f.get(c);await f.get(old);assert.equal(f.calls(),3);await f.get(b);assert.equal(f.calls(),4)
})
test('oversized responses are not retained',async()=>{
  const f=fixture({maxBytes:200});await f.get(old);await f.get(old);assert.equal(f.calls(),2)
})
test('total byte budget evicts older cached ranges',async()=>{
  const f=fixture({maxBytes:1000,maxEntries:6});await f.get(old);await f.get({...old,to:iso(base-7200000)});await f.get(old);assert.equal(f.calls(),3)
})
test('slow queries do not extend freshness past start time',async()=>{
  const f=fixture();let calls=0;const d=deferred();const get=createSystemUsageHistoryCache({now:()=>base+calls*6000,load:async()=>{calls++;return d.promise}});const a=get(live);d.resolve({coverage:{partial:false}});await a;await get(live);assert.equal(calls,2)
})
test('invalid and future-only ranges preserve original loader behavior',async()=>{
  let calls=0;const get=createSystemUsageHistoryCache({now:()=>base,load:async()=>{calls++;throw Error('original validation')}});for(const input of [{},{from:'bad',to:old.to},{from:iso(base+1),to:iso(base+1000)}]){await assert.rejects(get(input),/original validation/);await assert.rejects(get(input),/original validation/)}assert.equal(calls,6)
})
test('pending limit bypasses new keys while still coalescing tracked keys',async()=>{
  const d=deferred();let calls=0;const get=createSystemUsageHistoryCache({now:()=>base,maxPending:1,load:async()=>{calls++;return d.promise}});const a=get(old),b=get(old),c=get(live);d.resolve({ok:true});await Promise.all([a,b,c]);assert.equal(calls,2)
})
