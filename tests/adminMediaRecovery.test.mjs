import test from 'node:test'
import assert from 'node:assert/strict'
import {checkedCleanupKey,createAdminMediaCleanup} from '../src/services/adminMediaCleanup.service.js'
const id='a0000000-0000-4000-8000-000000000001', lease='a0000000-0000-4000-8000-000000000002'
const temp={target_id:id,lease_id:lease,kind:'temp',object_key:`payout-receipt-direct-temp/${id}/${lease}.jpg`}
const orphan={...temp,kind:'orphan',object_key:`payouts/${id}/r2-${lease}.webp`}
test('accept scoped temp',()=>assert.equal(checkedCleanupKey(temp),temp.object_key))
test('accept scoped orphan',()=>assert.equal(checkedCleanupKey(orphan),orphan.object_key))
test('reject cross-payout key',()=>assert.throws(()=>checkedCleanupKey({...temp,target_id:lease})))
test('reject arbitrary object path',()=>assert.throws(()=>checkedCleanupKey({...temp,object_key:'private-pdfs/book.pdf'})))
test('reject unknown kind',()=>assert.throws(()=>checkedCleanupKey({...temp,kind:'other'})))
test('reject malformed lease',()=>assert.throws(()=>checkedCleanupKey({...temp,lease_id:'abc'})))
test('reject suffix injection',()=>assert.throws(()=>checkedCleanupKey({...temp,object_key:temp.object_key+'/extra'})))
test('cleanup acknowledges only after delete',async()=>{const calls=[];const w=createAdminMediaCleanup({claim:async()=>temp,remove:async k=>calls.push(k),finish:async(r,ok)=>{calls.push(ok);return true}});assert.equal(await w.tick(),true);assert.deepEqual(calls,[temp.object_key,true])})
test('delete failure schedules retry',async()=>{let outcome;const w=createAdminMediaCleanup({claim:async()=>temp,remove:async()=>{throw Error()},finish:async(r,ok)=>{outcome=ok;return true}});await w.tick();assert.equal(outcome,false)})
test('invalid key never deleted',async()=>{let removed=false,outcome;const w=createAdminMediaCleanup({claim:async()=>({...temp,object_key:'x'}),remove:async()=>{removed=true},finish:async(r,ok)=>{outcome=ok;return true}});await w.tick();assert.equal(removed,false);assert.equal(outcome,false)})
test('idle no delete',async()=>{const w=createAdminMediaCleanup({claim:async()=>null,remove:async()=>assert.fail(),finish:async()=>assert.fail()});assert.equal(await w.tick(),false)})
test('concurrent ticks blocked',async()=>{let release;const w=createAdminMediaCleanup({claim:()=>new Promise(r=>{release=r}),remove:async()=>{},finish:async()=>true});const a=w.tick();assert.equal(await w.tick(),false);release(null);await a})
