import test from 'node:test';import assert from 'node:assert/strict';import {createReservedStagingRuntime} from './demoReservedStagingRuntime.mjs';
const flow=async()=>({status:'STAGING_RESERVED_NOT_SUBMITTED',executionAllowed:false});
test('default disabled',async()=>assert.equal((await createReservedStagingRuntime({flow:()=>assert.fail()})({})).status,'DISABLED'));
test('reviewed without submission',async()=>assert.deepEqual(await createReservedStagingRuntime({enabled:()=>true,flow,review:async()=>({status:'PROTECTION_REVIEW_ONLY',executionAllowed:false})})({}),{status:'STAGING_REVIEWED_NOT_SUBMITTED',executionAllowed:false}));
test('failed review requires reconciliation',async()=>assert.equal((await createReservedStagingRuntime({enabled:()=>true,flow,review:async()=>{throw Error()}})({})).status,'RECONCILIATION_REQUIRED'));
