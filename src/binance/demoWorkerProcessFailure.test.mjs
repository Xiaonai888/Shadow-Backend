import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoWorkerProcessOwner} from './demoWorkerProcessOwner.mjs';
const env={SHADOW_BINANCE_WORKER_ENABLED:'true',SHADOW_BINANCE_DEMO_ENABLED:'true',SHADOW_BINANCE_SCHEDULE_ENABLED:'true'};
test('close failure is sanitized and terminal',async()=>{const owner=createDemoWorkerProcessOwner({env,runtime:{start:()=>true,status:()=>({}),revokePolicy(){throw Error('private');},async close(){throw Error('private');}}});owner.start();await assert.rejects(owner.close(),{message:'WORKER_CLOSE_FAILED'});assert.equal(owner.status().state,'FAILED');assert.equal(owner.start(),false);});
test('startup failure requires explicit cleanup',async()=>{let closed=false;const owner=createDemoWorkerProcessOwner({env,runtime:{start(){throw Error('private');},status:()=>({}),revokePolicy(){},async close(){closed=true;}}});assert.equal(owner.start(),false);assert.equal(owner.status().state,'FAILED');await owner.close();assert.equal(closed,true);});
