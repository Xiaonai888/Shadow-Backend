import test from 'node:test'
import assert from 'node:assert/strict'
import { createDatabaseIoReadCache } from '../src/services/databaseIoReadCache.service.js'
const defer=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b});return {promise,resolve,reject}}
function fixture(options={}) {
  let clock=0,calls=0
  const cache=createDatabaseIoReadCache({now:()=>clock,read:async key=>({version:1,key,n:++calls,intervals:[{count:10}]}),...options})
  return {...cache,calls:()=>calls,advance:n=>clock+=n}
}
test('identical object reused across report consumers without mutation',async()=>{
  const f=fixture();const a=await f.get('day');a.intervals[0].count=999
  assert.equal((await f.get('day')).intervals[0].count,10);assert.equal(f.calls(),1)
})
test('different keys remain distinct',async()=>{const f=fixture();await f.get('day');await f.get('detail');assert.equal(f.calls(),2);assert.equal((await f.get('day')).key,'day')})
test('concurrent reads coalesce with isolated results',async()=>{
  const d=defer();let calls=0;const f=fixture({read:()=>{calls++;return d.promise}})
  const a=f.get('day'),b=f.get('day');d.resolve({version:1,rows:[1]});const [x,y]=await Promise.all([a,b]);x.rows.push(2);assert.deepEqual(y.rows,[1]);assert.equal(calls,1)
})
test('expires after sixty seconds',async()=>{const f=fixture();await f.get('a');f.advance(59999);await f.get('a');assert.equal(f.calls(),1);f.advance(1);await f.get('a');assert.equal(f.calls(),2)})
test('slow reads do not extend TTL',async()=>{const d=defer();let calls=0;const f=fixture({read:()=>{calls++;return d.promise}});const a=f.get('a');f.advance(60000);d.resolve({version:1});await a;await f.get('a');assert.equal(calls,2)})
test('missing, errors, and unsupported version not cached',async()=>{let calls=0;const f=fixture({read:async()=>{calls++;if(calls===1)return null;if(calls===2)throw Error('offline');return {version:2}}});assert.equal(await f.get('a'),null);await assert.rejects(f.get('a'),/offline/);await f.get('a');await f.get('a');assert.equal(calls,4)})
test('write invalidates only affected key',async()=>{const f=fixture();await f.get('a');await f.get('b');f.invalidate('a');await f.get('b');assert.equal(f.calls(),2);await f.get('a');assert.equal(f.calls(),3)})
test('in-flight pre-write read cannot overwrite newer result',async()=>{const d=defer();let calls=0;const f=fixture({read:()=>++calls===1?d.promise:Promise.resolve({version:1,n:2})});const a=f.get('a');await Promise.resolve();f.invalidate('a');assert.equal((await f.get('a')).n,2);d.resolve({version:1,n:1});await a;assert.equal((await f.get('a')).n,2);assert.equal(calls,2)})
test('configuration reset detaches all pending reads',async()=>{const d=defer();let calls=0;const f=fixture({read:()=>++calls===1?d.promise:Promise.resolve({version:1,n:2})});const a=f.get('a');await Promise.resolve();f.clear();await f.get('a');d.resolve({version:1,n:1});await a;assert.equal((await f.get('a')).n,2)})
test('entry cap evicts least recently used',async()=>{const f=fixture({maxEntries:2});await f.get('a');await f.get('b');await f.get('a');await f.get('c');await f.get('a');assert.equal(f.calls(),3);await f.get('b');assert.equal(f.calls(),4)})
test('oversized object not retained',async()=>{const f=fixture({maxBytes:100});await f.get('a');await f.get('a');assert.equal(f.calls(),2)})
test('total memory budget bounds cached objects',async()=>{const f=fixture({maxBytes:600});await f.get('a');await f.get('b');await f.get('a');assert.equal(f.calls(),3)})
test('pending cap preserves original reads and coalesces tracked keys',async()=>{const d=defer();let calls=0;const f=fixture({maxPending:1,read:()=>{calls++;return d.promise}});const a=f.get('a'),b=f.get('a'),c=f.get('b');d.resolve({version:1});await Promise.all([a,b,c]);assert.equal(calls,2)})
