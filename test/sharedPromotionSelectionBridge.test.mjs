import test from 'node:test'
import assert from 'node:assert/strict'
import {createSharedPromotionSelectionBridge} from '../src/services/socialMedia/sharedPromotionSelectionBridge.service.js'
const job={id:'test-job',language:'km',kind:'update',payload:{v2_revision:1}}
const input={job,settings:{enabled:true,language:'km'},decision:{eligible:true}}
function fixture(options={}){const calls=[];const bridge=createSharedPromotionSelectionBridge({enabled:()=>true,store:{stage:async j=>{calls.push(j);return {state:'staged'}}},...options});return {bridge,calls}}
test('disabled flag leaves old Telegram flow untouched',async()=>{const {bridge,calls}=fixture({enabled:()=>false});assert.deepEqual(await bridge.stageValidated(input),{state:'disabled'});assert.equal(calls.length,0)})
test('only validated and matching language can stage',async()=>{const {bridge,calls}=fixture();for(const x of [{...input,decision:{eligible:false}},{...input,settings:{enabled:true,language:'en'}},{...input,settings:{enabled:false,language:'km'}}])assert.deepEqual(await bridge.stageValidated(x),{state:'ineligible'});assert.equal(calls.length,0);assert.deepEqual(await bridge.stageValidated(input),{state:'staged'});assert.deepEqual(calls,[job])})
test('legacy updates and optional legacy posts are skipped',async()=>{const {bridge,calls}=fixture();for(const j of [{...job,payload:{}},{...job,kind:'completed'}])assert.deepEqual(await bridge.stageValidated({...input,job:j}),{state:'unsupported'});assert.equal(calls.length,0)})
test('staging failure reported without blocking old Telegram send or leaking provider error',async()=>{const errors=[];const {bridge}=fixture({store:{stage:async()=>{throw Error('private-token')}},onError:e=>errors.push(e)});assert.deepEqual(await bridge.stageValidated(input),{state:'failed'});assert.deepEqual(errors,[{code:'SHARED_PROMOTION_STAGE_FAILED',jobId:job.id,language:'km'}])})
test('group and solo use exactly the selected source job',async()=>{const {bridge,calls}=fixture();for(const kind of ['group','solo']){const j={...job,kind};assert.deepEqual(await bridge.stageValidated({...input,job:j}),{state:'staged'});assert.equal(calls.at(-1),j)}})
