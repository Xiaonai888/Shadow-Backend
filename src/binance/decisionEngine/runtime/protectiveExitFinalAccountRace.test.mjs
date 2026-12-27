import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectiveExitTickDriver} from './protectiveExitTickDriver.mjs';
const scope={accountId:'11111111-1111-4111-8111-111111111111',reservationId:'shd_'+'a'.repeat(32),symbol:'BTCUSDT'};
const evidence={...scope,status:'HOLD_RECEIPT_PREVIEW',researchOnly:true,executionAllowed:false,exchangeEventVerified:false};
test('stop during asynchronous account recheck suppresses signal',async()=>{let calls=0,d;d=createProtectiveExitTickDriver({fixed:{inspect:async()=>evidence},trailing:{inspect:async()=>null},enabled:()=>true,isolatedStaging:()=>true,clock:()=>100,activeAccount:async()=>{if(++calls===2)d.stop();return scope.accountId;}});const r=await d.inspect(scope);assert.notEqual(r.status,'NO_ACTION_MONITOR_ONLY');assert.equal(r.executionAllowed,false);assert.equal(r.submitAllowed,false);});
