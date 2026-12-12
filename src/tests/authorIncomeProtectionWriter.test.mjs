import test from 'node:test'
import assert from 'node:assert/strict'
import { authorIncomeProtectionCutoff, insertProtectedAuthorEarnings } from '../services/authorIncomeProtectionWriter.service.js'
const cutoff='2026-01-01T00:00:00.000Z'
const env={SHADOW_AUTHOR_INCOME_PROTECTION_READY:'true',SHADOW_AUTHOR_INCOME_PROTECTION_ENABLED_AT:cutoff}
const row={unlock_transaction_id:'a'}
test('default off',()=>assert.equal(authorIncomeProtectionCutoff({}),null))
test('valid explicit cutoff',()=>assert.equal(authorIncomeProtectionCutoff(env),cutoff))
test('invalid or missing cutoff rejected',()=>{for(const v of [undefined,'bad','2099-01-01T00:00:00Z'])assert.throws(()=>authorIncomeProtectionCutoff({...env,SHADOW_AUTHOR_INCOME_PROTECTION_ENABLED_AT:v}))})
test('affiliate paths remain excluded',()=>{for(const k of ['SHADOW_REFERRAL_EPISODE_ACCOUNTING_READY','SHADOW_SELLER_EPISODE_ACCOUNTING_READY'])assert.throws(()=>authorIncomeProtectionCutoff({...env,[k]:'true'}))})
test('uses one RPC and returns canonical rows',async()=>{let calls=0; const data=[{...row,author_share_percent:50}]; assert.deepEqual(await insertProtectedAuthorEarnings({rpc:async(name,args)=>{calls++;assert.equal(name,'shadow_insert_protected_author_earnings_v1');assert.deepEqual(args,{p_rows:[row],p_enabled_at:cutoff});return {data}}},[row],cutoff),data);assert.equal(calls,1)})
test('duplicate keys rejected before RPC',async()=>{await assert.rejects(insertProtectedAuthorEarnings({},[row,row],cutoff),/INVALID_KEYS/)})
test('empty batch needs no RPC',async()=>assert.deepEqual(await insertProtectedAuthorEarnings({},[],cutoff),[]))
test('RPC failure does not fall back',async()=>{let calls=0;await assert.rejects(insertProtectedAuthorEarnings({rpc:async()=>{calls++;return {error:new Error('network')}}},[row],cutoff),/network/);assert.equal(calls,1)})
test('incomplete or wrong canonical response rejected',async()=>{for(const data of [null,[],[{unlock_transaction_id:'b'}]])await assert.rejects(insertProtectedAuthorEarnings({rpc:async()=>({data})},[row],cutoff),/INVALID_RESULT/)})
