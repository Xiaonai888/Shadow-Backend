import test from 'node:test';import assert from 'node:assert/strict';
import {classifyProtectiveTick} from './protectiveExitTickBoundary.mjs';
const scope={accountId:'11111111-1111-4111-8111-111111111111',reservationId:'shd_'+'a'.repeat(32),symbol:'BTCUSDT'};
for(const status of ['STOP_LOSS_RECEIPT_PREVIEW','TAKE_PROFIT_RECEIPT_PREVIEW','HOLD_RECEIPT_PREVIEW'])test(status+' never authorizes execution',()=>{const r=classifyProtectiveTick({scope,fixed:{...scope,status,researchOnly:true,executionAllowed:false,exchangeEventVerified:false}});for(const k of ['executionAllowed','reservationAllowed','submitAllowed','releaseAllowed','retryAllowed'])assert.equal(r[k],false);});
