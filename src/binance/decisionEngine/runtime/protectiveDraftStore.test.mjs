import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectiveDraftStore} from './protectiveDraftStore.mjs';
const scope={accountId:'12345678-1234-1234-1234-123456789abc',reservationId:'shd_'+'a'.repeat(32),symbol:'BTCUSDT'};
function fake(data,error=null){const calls=[];const q={};for(const k of ['schema','from','select','eq','limit'])q[k]=(...a)=>{calls.push([k,...a]);return q};q.maybeSingle=async()=>({data,error});return {q,calls};}
test('scoped bounded read never arms protection',async()=>{const {q,calls}=fake({reservation_id:scope.reservationId,account_id:scope.accountId,symbol:scope.symbol});assert.deepEqual(await createProtectiveDraftStore(q).read(scope),{status:'DRAFT_PRESENT_NOT_ARMED',executionAllowed:false});assert.deepEqual(calls.slice(-4),[['eq','reservation_id',scope.reservationId],['eq','account_id',scope.accountId],['eq','symbol',scope.symbol],['limit',1]]);});
test('invalid scope avoids I/O',async()=>{const {q,calls}=fake(null);assert.equal((await createProtectiveDraftStore(q).read({...scope,accountId:'bad'})).status,'INVALID_SCOPE');assert.equal(calls.length,0);});
test('missing, error and mismatched rows fail closed',async()=>{for(const [data,error,status] of [[null,null,'DRAFT_MISSING'],[null,{},'STORAGE_UNAVAILABLE'],[{symbol:'ETHUSDT'},null,'SCOPE_MISMATCH']])assert.equal((await createProtectiveDraftStore(fake(data,error).q).read(scope)).status,status);});
