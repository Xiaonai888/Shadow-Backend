import test from 'node:test';import assert from 'node:assert/strict';import {createPositionOrderVerifier} from './positionOrderVerifier.mjs';
const scope={accountId:'12345678-1234-1234-1234-123456789abc',reservationId:'shd_'+'a'.repeat(32)};
const client=(result)=>({schema:s=>({rpc:async(n,a)=>{assert.equal(s,'public');assert.equal(n,'binance_bot_verify_position_order');assert.deepEqual(a,{p_account:scope.accountId,p_reservation:scope.reservationId});return result;}})});
test('verified stays locked',async()=>assert.deepEqual(await createPositionOrderVerifier(client({data:true}))(scope),{status:'VERIFIED',executionAllowed:false}));
test('mismatch blocks',async()=>assert.equal((await createPositionOrderVerifier(client({data:false}))(scope)).status,'RECONCILIATION_REQUIRED'));
test('database error blocks',async()=>assert.equal((await createPositionOrderVerifier(client({data:true,error:{}}))(scope)).status,'RECONCILIATION_REQUIRED'));
test('invalid scope never calls DB',async()=>assert.equal((await createPositionOrderVerifier(null)({})).status,'INVALID_SCOPE'));
test('exception blocks',async()=>assert.equal((await createPositionOrderVerifier(null)(scope)).executionAllowed,false));
