import test from 'node:test';
import assert from 'node:assert/strict';
import { createProtectiveRecoveryContinuation } from './protectiveRecoveryContinuation.mjs';
import { createProtectiveArmRevision } from './protectiveArmRevision.mjs';
import { createProtectiveExitFinalization } from './protectiveExitFinalization.mjs';

const accountId='12345678-1234-1234-1234-123456789abc';
const reservationId='shd_'+'b'.repeat(32);
const scope={accountId,reservationId};
const verify='binance_bot_verify_position_order';
const bind='binance_bot_bind_protective_state';
const arm='binance_bot_arm_protective_revision';
const finalize='binance_bot_finalize_protective_exit';
function scripted(actions){const calls=[];const client={schema(n){assert.equal(n,'public');return{rpc(method,args){calls.push({method,args});return actions[method]?.(args)??Promise.resolve({data:true});}}}};return{calls,client};}

test('disabled by default: zero database calls for BUY or SELL', async()=>{
 const {client,calls}=scripted({});const service=createProtectiveRecoveryContinuation({client});
 assert.equal((await service.continueVerified({...scope,side:'BUY'})).status,'DISABLED');
 assert.equal((await service.continueVerified({...scope,side:'SELL'})).status,'DISABLED');
 assert.equal(calls.length,0);
});

test('switch off after verify prevents binding and finalization',async()=>{
 let on=true;const {client,calls}=scripted({[verify]:async()=>{on=false;return{data:true}}});
 const service=createProtectiveRecoveryContinuation({client,enabled:()=>on});
 assert.equal((await service.continueVerified({...scope,side:'SELL'})).status,'DISABLED');
 assert.deepEqual(calls.map(x=>x.method),[verify]);
});

test('switch off after binding prevents arming',async()=>{
 let on=true;const {client,calls}=scripted({[bind]:async()=>{on=false;return{data:true}}});
 const service=createProtectiveRecoveryContinuation({client,enabled:()=>on});
 assert.equal((await service.continueVerified({...scope,side:'BUY'})).status,'DISABLED_AFTER_BIND');
 assert.deepEqual(calls.map(x=>x.method),[verify,bind]);
});

test('concurrent explicit continuations single flight, not a worker',async()=>{
 let resume;const wait=new Promise(resolve=>{resume=resolve});
 const {client,calls}=scripted({[verify]:()=>wait});
 const service=createProtectiveRecoveryContinuation({client,enabled:()=>true});
 const first=service.continueVerified({...scope,side:'BUY'});
 const second=await service.continueVerified({...scope,side:'BUY'});
 assert.equal(second.status,'CONTINUATION_BUSY');
 resume({data:false});
 assert.equal((await first).status,'LEDGER_VERIFICATION_REQUIRED');
 assert.deepEqual(calls.map(x=>x.method),[verify]);
});

test('throwing verifier fails closed and never mutates',async()=>{
 const {client,calls}=scripted({[verify]:()=>{throw Error('offline')}});
 const service=createProtectiveRecoveryContinuation({client,enabled:()=>true});
 assert.equal((await service.continueVerified({...scope,side:'SELL'})).status,'LEDGER_VERIFICATION_REQUIRED');
 assert.deepEqual(calls.map(x=>x.method),[verify]);
});

test('finalization failure and arm error preserve no-execution contract',async()=>{
 const a=scripted({[arm]:async()=>({error:{message:'test'}})});
 const f=scripted({[finalize]:async()=>({error:{message:'test'}})});
 assert.deepEqual(await createProtectiveArmRevision(a.client).arm(scope),{status:'ARM_UNAVAILABLE',executionAllowed:false});
 assert.deepEqual(await createProtectiveExitFinalization(f.client).finalize(scope),{status:'FINALIZATION_UNAVAILABLE',executionAllowed:false});
});

test('adapter-level reentrancy blocks double arm RPC',async()=>{
 let resume;const pause=new Promise(resolve=>{resume=resolve});
 const {client,calls}=scripted({[arm]:()=>pause});
 const adapter=createProtectiveArmRevision(client);
 const first=adapter.arm(scope);
 assert.equal((await adapter.arm(scope)).status,'ARM_BUSY');
 resume({data:true});
 assert.equal((await first).status,'POSITION_REVISION_ARMED_NOT_EXECUTABLE');
 assert.deepEqual(calls.map(x=>x.method),[arm]);
});

test('adapter-level reentrancy blocks double exit-finalization RPC',async()=>{
 let resume;const pause=new Promise(resolve=>{resume=resolve});
 const {client,calls}=scripted({[finalize]:()=>pause});
 const adapter=createProtectiveExitFinalization(client);
 const first=adapter.finalize(scope);
 assert.equal((await adapter.finalize(scope)).status,'FINALIZATION_BUSY');
 resume({data:true});
 assert.equal((await first).status,'EXIT_ACCOUNTING_FINALIZED');
 assert.deepEqual(calls.map(x=>x.method),[finalize]);
});
