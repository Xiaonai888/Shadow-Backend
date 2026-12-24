import test from 'node:test';import assert from 'node:assert/strict';import {exitRecoveryGate} from './exitRecoveryGate.mjs';
const binding={accountId:'a',symbol:'BTCUSDT',lastTradeId:'1',lastExecutedAt:'2026-12-24T00:00:00Z'};const x={binding,position:{...binding,verified:true},controls:{mode:'SPOT_DEMO',manualStop:false,pendingOrder:false,accountSwitchPending:false},preview:{status:'STOP_LOSS_PREVIEW',researchOnly:true,executionAllowed:false}};
test('exit remains review only',()=>assert.deepEqual(exitRecoveryGate(x),{status:'EXIT_REVIEW_REQUIRED',executionAllowed:false}));
test('stop and pending block',()=>{for(const k of ['manualStop','pendingOrder','accountSwitchPending'])assert.equal(exitRecoveryGate({...x,controls:{...x.controls,[k]:true}}).status,'CONTROL_BLOCKED')});
test('changed ledger blocks',()=>assert.equal(exitRecoveryGate({...x,position:{...x.position,lastTradeId:'2'}}).status,'RECONCILIATION_REQUIRED'));
