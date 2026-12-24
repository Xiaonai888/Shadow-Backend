import test from 'node:test';
import assert from 'node:assert/strict';
import {classifyProtectiveExit as classify} from './protectiveExitOutcome.mjs';
const id='shd_'+'a'.repeat(32), scope={account_id:'a',symbol:'BTCUSDT'};
const fixture=()=>({claim:{...scope,exit_reservation_id:id,quantity:'1'},reservation:{...scope,id,side:'SELL',state:'RECONCILED',quantity:'1'},summary:{status:'FILLED',quantity:'1'},position:{...scope,quantity:'0'},ledgerVerified:true,baseCommission:'0'});
function check(f,status){const x=classify(f);assert.equal(x.status,status);assert.equal(x.executionAllowed,false);assert.equal(x.releaseClaim,false);}
test('full exit',()=>check(fixture(),'POSITION_CLOSED_VERIFIED'));
test('partial terminal exit',()=>{const f=fixture();f.summary={status:'CANCELED',quantity:'0.4'};f.position.quantity='0.6';check(f,'PARTIAL_EXIT_REQUIRES_REBIND');});
test('base fee included',()=>{const f=fixture();f.summary={status:'CANCELED',quantity:'0.4'};f.baseCommission='0.01';f.position.quantity='0.59';check(f,'PARTIAL_EXIT_REQUIRES_REBIND');});
test('zero fill holds claim',()=>{const f=fixture();f.summary={status:'REJECTED',quantity:'0'};f.position.quantity='1';check(f,'ZERO_FILL_REQUIRES_CLAIM_REVIEW');});
test('unknown holds',()=>{const f=fixture();f.reservation.state='UNKNOWN';check(f,'UNVERIFIED_EXIT');});
test('ledger not verified',()=>{const f=fixture();f.ledgerVerified=false;check(f,'UNVERIFIED_EXIT');});
test('wrong account',()=>{const f=fixture();f.position.account_id='b';check(f,'UNVERIFIED_EXIT');});
test('wrong remaining quantity',()=>{const f=fixture();f.position.quantity='0.1';check(f,'QUANTITY_MISMATCH');});
test('open order',()=>{const f=fixture();f.summary.status='PARTIALLY_FILLED';check(f,'NONTERMINAL_EXIT');});
test('invalid decimal',()=>{const f=fixture();f.baseCommission='NaN';check(f,'INVALID_EXIT_EVIDENCE');});
