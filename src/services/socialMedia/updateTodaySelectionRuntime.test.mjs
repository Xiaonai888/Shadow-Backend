import test from 'node:test'
import assert from 'node:assert/strict'
import {createUpdateTodaySelectionRuntime} from './updateTodaySelectionRuntime.service.js'
const job={id:'q',kind:'update',language:'km',due_at:'2026-12-30T01:00:00Z',story_id:'s',episode_id:'e'}
for(const [enabled,kind,expected] of [[false,'update',0],[true,'solo',0],[true,'update',1]])test(`${enabled} ${kind}`,async()=>{
 let writes=0,loads=0
 const store=createUpdateTodaySelectionRuntime({selectionStore:{stage:async()=>({state:'staged'})},snapshotStore:{write:async(j,c)=>{writes++;assert.equal(c.caption,'x');return true}},loadContent:async input=>{loads++;assert.equal(input.items[0].story_id,'s');return {caption:'x'}},enabled:()=>enabled})
 assert.deepEqual(await store.stage({...job,kind}),{state:'staged'});assert.equal(writes,expected);assert.equal(loads,expected)
})
test('snapshot failure preserves selection',async()=>{let errors=0;const store=createUpdateTodaySelectionRuntime({selectionStore:{stage:async()=>({state:'existing'})},snapshotStore:{write:async()=>{throw Error()}},loadContent:async()=>({}),enabled:()=>true,onError:()=>errors++});assert.equal((await store.stage(job)).state,'existing');assert.equal(errors,1)})
