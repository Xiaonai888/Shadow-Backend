import test from 'node:test'
import assert from 'node:assert/strict'
import { recordEpisodeViewIntegrity } from '../src/services/episodeViewIntegrity.service.js'
import { enqueueFailedEpisodeView } from '../src/services/episodeViewRecovery.service.js'
const p={userId:'u',storyId:'s',episodeId:'e',eventId:'6e3909a7-d2a0-49e8-b5a9-851b823c2984',mode:'qualified'}
test('failed count hands off once with original identity, even if enqueue fails',async()=>{
 for(const fail of [false,true]){
 const calls=[];const original=new Error('count timeout');
 const db={rpc:async(name,args)=>{calls.push([name,args]);if(calls.length===1)throw original;if(fail)throw new Error('queue offline');return {error:null}}};
 await assert.rejects(recordEpisodeViewIntegrity(db,p),e=>e===original);
 assert.equal(calls.length,2);assert.deepEqual(calls[1],['enqueue_episode_view_recovery_v1',{p_user_id:'u',p_event_id:p.eventId,p_story_id:'s',p_episode_id:'e',p_mode:'qualified'}]);
 }
})
test('legacy failure without ID never enqueues',async()=>{
 let calls=0;const db={rpc:async()=>{calls++;throw new Error('offline')}};
 await assert.rejects(recordEpisodeViewIntegrity(db,{...p,eventId:null}));assert.equal(calls,1)
})
test('queue RPC error is not success',async()=>{assert.equal(await enqueueFailedEpisodeView({rpc:async()=>({error:new Error('failed')})},p),false)})
test('successful queue handoff returns true',async()=>{assert.equal(await enqueueFailedEpisodeView({rpc:async()=>({error:null})},p),true)})
