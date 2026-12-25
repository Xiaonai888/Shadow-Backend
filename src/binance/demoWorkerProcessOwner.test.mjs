import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoWorkerProcessOwner} from './demoWorkerProcessOwner.mjs';
const enabled=()=>({SHADOW_BINANCE_WORKER_ENABLED:'true',SHADOW_BINANCE_DEMO_ENABLED:'true',SHADOW_BINANCE_SCHEDULE_ENABLED:'true'});
function fixture(env={}){const calls=[];const owner=createDemoWorkerProcessOwner({env,runtime:{start(){calls.push('start');return true;},status(){return {};},revokePolicy(){calls.push('revoke');},async close(){calls.push('close');}}});return {owner,calls};}
test('disabled default',async()=>{const {owner,calls}=fixture();assert.equal(owner.start(),false);assert.deepEqual(calls,[]);await owner.close();});
test('one start and terminal idempotent close',async()=>{const {owner,calls}=fixture(enabled());assert.equal(owner.start(),true);assert.equal(owner.start(),false);const p=owner.close();assert.equal(owner.close(),p);assert.equal(owner.start(),false);await p;assert.deepEqual(calls,['start','revoke','close']);assert.equal(owner.status().state,'CLOSED');});
test('explicit revocation',async()=>{const {owner,calls}=fixture(enabled());owner.start();owner.revoke();assert.deepEqual(calls,['start','revoke']);await owner.close();});
