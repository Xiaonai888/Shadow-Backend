import test from 'node:test'
import assert from 'node:assert/strict'
import {createUpdateTodaySnapshotStore} from './updateTodaySnapshotStore.service.js'
const id='12345678-1234-1234-1234-123456789012'
test('read uses source queue identity',async()=>{const s=createUpdateTodaySnapshotStore({rpc:async(n,a)=>{assert.equal(n,'shared_promotion_snapshot_read_v12');assert.deepEqual(a,{p_queue:id});return {data:null}}});assert.equal(await s.read({shared_source_queue_id:id}),null)})
test('invalid identity never calls database',async()=>{const s=createUpdateTodaySnapshotStore({rpc:()=>assert.fail()});await assert.rejects(s.read({}));await assert.rejects(s.write({},{}))})
test('database errors propagate',async()=>{const s=createUpdateTodaySnapshotStore({rpc:async()=>({error:{}})});await assert.rejects(s.read({shared_source_queue_id:id}),/SOCIAL_SNAPSHOT_DB_FAILED/)})
