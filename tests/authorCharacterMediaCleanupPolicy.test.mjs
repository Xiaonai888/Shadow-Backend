import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanupTargets, cleanupRetiredCharacterRow } from '../src/services/authorCharacterMediaCleanupPolicy.service.js'
const key='author-characters/profile/owner_1/1700000000000-ab123456-1234-1234-1234-123456789abc.webp'
const legacyBase='https://media.example.com', now=()=>1700000000000
const row={url:'https://character-media.invalid/'+key,object_key:key,author_id:'owner_1',kind:'profile',lease:new Date(now()+900000).toISOString()}
function mock(overrides={}){const calls=[];return {calls,legacyBase,now,deletePrivate:async k=>calls.push(['private',k]),deleteLegacy:async k=>calls.push(['legacy',k]),finish:async r=>{calls.push(['finish',r.object_key]);return true},...overrides}}
test('private reference only removes private object',async()=>{const deps=mock();await cleanupRetiredCharacterRow(row,deps);assert.deepEqual(deps.calls,[['private',key],['finish',key]])})
test('legacy reference removes private copy and old public object before acknowledgement',async()=>{const deps=mock();await cleanupRetiredCharacterRow({...row,url:legacyBase+'/'+key},deps);assert.deepEqual(deps.calls,[['private',key],['legacy',key],['finish',key]])})
test('untrusted origin, mismatched key, owner, kind, expired or invalid lease rejected',()=>{for(const bad of [{url:'https://evil.example/'+key},{object_key:key.replace('/profile/','/gallery/')},{author_id:'other'},{kind:'gallery'},{lease:new Date(now()).toISOString()},{lease:'bad'}])assert.throws(()=>cleanupTargets({...row,...bad},legacyBase,now()))})
test('no legacy fallback when legacy origin missing',()=>assert.throws(()=>cleanupTargets({...row,url:legacyBase+'/'+key},'',now())))
test('private failure leaves DB row and public object',async()=>{const deps=mock({deletePrivate:async()=>{throw Error('R2 down')}});await assert.rejects(cleanupRetiredCharacterRow({...row,url:legacyBase+'/'+key},deps));assert.deepEqual(deps.calls,[])})
test('legacy failure leaves DB row for retry',async()=>{const deps=mock({deleteLegacy:async()=>{throw Error('R2 down')}});await assert.rejects(cleanupRetiredCharacterRow({...row,url:legacyBase+'/'+key},deps));assert.deepEqual(deps.calls,[['private',key]])})
test('expired lease during deletion prevents acknowledgement',async()=>{let time=now();const deps=mock({now:()=>time,deletePrivate:async()=>{time+=900000}});await assert.rejects(cleanupRetiredCharacterRow(row,deps),/LEASE_EXPIRED/);assert.deepEqual(deps.calls,[])})
test('lost lease is not counted as success',async()=>{const deps=mock({finish:async()=>false});await assert.rejects(cleanupRetiredCharacterRow(row,deps),/LEASE_LOST/)})
