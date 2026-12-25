import test from 'node:test';import assert from 'node:assert/strict';import {reviewStagingOutcome as review} from './demoStagingRecoveryGate.mjs';
test('confirmed reservation remains held',()=>assert.equal(review({status:'STAGING_REVIEWED_NOT_SUBMITTED',executionAllowed:false}).status,'HELD_FOR_REVIEW'));
test('unknown or unsafe response blocks',()=>{for(const x of [null,{}, {status:'STAGING_REVIEWED_NOT_SUBMITTED',executionAllowed:true}])assert.deepEqual(review(x),{status:'RECONCILIATION_REQUIRED',executionAllowed:false});});
