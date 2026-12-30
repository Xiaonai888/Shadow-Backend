import test from 'node:test';import assert from 'node:assert/strict';
import {createProtectiveSellExecutionRehearsal as create} from './protectiveSellExecutionRehearsal.mjs';
const p={accountId:'11111111-1111-4111-8111-111111111111',entryId:'shd_'+'1'.repeat(32),exitId:'shd_'+'2'.repeat(32),symbol:'BTCUSDT',quantity:'0.1',trigger:'STOP_LOSS',tradeId:'12',executedAt:'2026-12-30T00:00:00Z'};
const claim={order_id:p.exitId,account_id:p.accountId};
test('default off',async()=>assert.equal((await create({readClaim:()=>{throw Error()}}).inspect(p)).status,'DISABLED_OR_BUSY'));
test('claim only permits recovery lookup',async()=>{const r=await create({enabled:()=>true,readClaim:async()=>claim}).inspect(p);assert.equal(r.status,'RECOVERY_LOOKUP_REQUIRED');assert.equal(r.executionAllowed,false)});
test('wrong account denied',async()=>assert.equal((await create({enabled:()=>true,readClaim:async()=>({...claim,account_id:'wrong'})}).inspect(p)).status,'CLAIM_UNVERIFIED'));
test('read failure held',async()=>assert.equal((await create({enabled:()=>true,readClaim:async()=>{throw Error()}}).inspect(p)).status,'CLAIM_UNVERIFIED'));
test('concurrent read and revoke',async()=>{let release;let on=true;const x=create({enabled:()=>on,readClaim:()=>new Promise(r=>release=r)});const first=x.inspect(p);assert.equal((await x.inspect(p)).status,'DISABLED_OR_BUSY');on=false;release(claim);assert.equal((await first).status,'DISABLED')});
