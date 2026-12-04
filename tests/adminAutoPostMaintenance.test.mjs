import test from 'node:test'
import assert from 'node:assert/strict'
import {createAdminAutoPostCleanup,CLEANUP_AGE_MS,CLEANUP_PREFIX,CLEANUP_PAGE_SIZE,isAutoPostCleanupKey} from '../src/services/adminAutoPost/cleanup.service.js'
import {createAdminAutoPostHistory,validateAutoPostHistory} from '../src/services/adminAutoPost/history.service.js'
const now=Date.parse('2026-12-04T07:00:00Z')
const actor='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',request='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
const old=now-CLEANUP_AGE_MS-1000
const key=(n=1,stamp=old)=>`${CLEANUP_PREFIX}${actor}/${request}/${stamp}-cccccccc-cccc-cccc-cccc-${String(n).padStart(12,'0')}.jpg`
const item=(n=1,stamp=old,modified=stamp)=>({key:key(n,stamp),lastModified:new Date(modified)})
function setup({items=[item()],nextCursor=null,approved,enabled=()=>true,remove,unreferenced,list}={}){
 const calls={list:[],check:[],remove:[],errors:[]}
 const service=createAdminAutoPostCleanup({clock:()=>now,enabled,onError:c=>calls.errors.push(c),list:async p=>{calls.list.push(p);return list?list(p):{items,nextCursor}},unreferenced:async keys=>{calls.check.push(keys);return unreferenced?unreferenced(keys):approved??keys},remove:async k=>{calls.remove.push(k);if(remove)await remove(k)}})
 return {service,calls}
}
test('disabled cleanup performs no requests',async()=>{const {service,calls}=setup({enabled:()=>false});assert.equal((await service.tick()).skipped,true);assert.deepEqual(calls.list,[])})
test('only exact finalized namespace accepted',()=>{assert.equal(isAutoPostCleanupKey(key()),true);for(const k of ['media-direct-temp/admin/a.jpg',key().replace('.jpg','.svg'),key().replace(actor,'../x'),key().toUpperCase(),key()+'?x=1'])assert.equal(isAutoPostCleanupKey(k),false)})
test('old unreferenced media deleted, referenced kept',async()=>{const {service,calls}=setup({items:[item(1),item(2)],approved:[key(2)]});assert.deepEqual(await service.tick(),{scanned:2,deleted:1,failed:0,hasMore:false});assert.deepEqual(calls.remove,[key(2)])})
test('all referenced: no deletion',async()=>{const {service,calls}=setup({approved:[]});assert.equal((await service.tick()).deleted,0);assert.deepEqual(calls.remove,[])})
test('fresh filename or recent modification is protected',async()=>{const {service,calls}=setup({items:[item(1,now-100),item(2,old,now-100),{key:key(3),lastModified:null}]});await service.tick();assert.deepEqual(calls.check,[])})
test('mixed prefix and duplicate listing excluded',async()=>{const {service,calls}=setup({items:[item(),item(),{key:'other-feature/a.jpg',lastModified:new Date(old)}]});await service.tick();assert.deepEqual(calls.check,[[key()]])})
test('database failure prevents all deletion',async()=>{const {service,calls}=setup({unreferenced:()=>{throw Error('db')}});assert.equal((await service.tick()).failed,1);assert.deepEqual(calls.remove,[])})
test('unexpected approved key fails closed',async()=>{const {service,calls}=setup({approved:[key(8)]});assert.equal((await service.tick()).failed,1);assert.deepEqual(calls.remove,[])})
test('duplicate approved keys fail closed',async()=>{const {service,calls}=setup({approved:[key(),key()]});await service.tick();assert.deepEqual(calls.remove,[])})
test('one failed delete does not stop other approved keys',async()=>{const {service,calls}=setup({items:[item(1),item(2)],remove:k=>{if(k===key(1))throw Error()}});assert.equal((await service.tick()).deleted,1);assert.deepEqual(calls.errors,['AAP_CLEANUP_DELETE_FAILED'])})
test('one bounded R2 page per tick and continuation',async()=>{const {service,calls}=setup({list:p=>({items:[],nextCursor:p.cursor===null?'cursor-2':null})});assert.equal((await service.tick()).hasMore,true);assert.equal((await service.tick()).hasMore,false);assert.deepEqual(calls.list,[{prefix:CLEANUP_PREFIX,cursor:null,limit:CLEANUP_PAGE_SIZE},{prefix:CLEANUP_PREFIX,cursor:'cursor-2',limit:CLEANUP_PAGE_SIZE}])})
test('oversized listing fails closed',async()=>{const {service,calls}=setup({items:Array.from({length:31},(_,i)=>item(i))});await service.tick();assert.deepEqual(calls.check,[])})
test('concurrent cleanup tick skipped',async()=>{let release;const {service}=setup({list:()=>new Promise(r=>{release=r})});const first=service.tick();assert.equal((await service.tick()).skipped,true);release({items:[],nextCursor:null});await first})
test('stop between deletions prevents next deletion',async()=>{let active=true;const {service,calls}=setup({items:[item(1),item(2)],enabled:()=>active,remove:()=>{active=false}});await service.tick();assert.deepEqual(calls.remove,[key(1)])})
const row={id:actor,post_id:request,destination_id:'tg:test',actor_id:null,action:'failed',error_code:'AAP_PROVIDER_REJECTED',created_at:'2026-12-04T07:00:00Z'}
function historyDb(data,error=null){const calls=[];const q={};for(const m of ['select','eq','order'])q[m]=(...a)=>{calls.push([m,...a]);return q};q.range=(...a)=>{calls.push(['range',...a]);return Promise.resolve({data,error})};return {calls,from:n=>{calls.push(['from',n]);return q}}}
test('history validation defaults and page limit',()=>{assert.deepEqual(validateAutoPostHistory(),{postId:null,destinationId:null,action:'all',page:1,limit:30});for(const x of [{limit:31},{page:0},{page:1001},{action:'other'},{postId:'bad'},{destinationId:'a/b'},{x:1}])assert.throws(()=>validateAutoPostHistory(x))})
test('history read-only exact filters and pagination',async()=>{const db=historyDb([row]);const r=await createAdminAutoPostHistory(db).list({postId:request,destinationId:'tg:test',action:'failed',page:'2',limit:'10'});assert.equal(r.items[0].errorCode,'AAP_PROVIDER_REJECTED');assert.equal(r.hasMore,false);assert.deepEqual(db.calls.at(-1),['range',10,20]);assert.ok(db.calls.some(x=>x[0]==='eq'&&x[1]==='post_id'&&x[2]===request))})
test('history extra row indicates hasMore',async()=>{const db=historyDb([row,row]);const r=await createAdminAutoPostHistory(db).list({limit:1});assert.equal(r.items.length,1);assert.equal(r.hasMore,true)})
test('history DB errors sanitized',async()=>{await assert.rejects(createAdminAutoPostHistory(historyDb(null,{message:'secret'})).list({}),{code:'AAP_DATABASE_UNAVAILABLE',status:503})})
test('history invalid row rejected',async()=>{await assert.rejects(createAdminAutoPostHistory(historyDb([{...row,error_code:'secret token'}])).list({}),{code:'AAP_DATABASE_UNAVAILABLE'})})
test('history invalid input never calls database',async()=>{const db=historyDb([]);await assert.rejects(createAdminAutoPostHistory(db).list({limit:500}));assert.deepEqual(db.calls,[])})
test('history wrong destination result rejected',async()=>{await assert.rejects(createAdminAutoPostHistory(historyDb([row])).list({destinationId:'tg:other'}),{code:'AAP_DATABASE_UNAVAILABLE'})})
