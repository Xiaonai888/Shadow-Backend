import test from 'node:test'
import assert from 'node:assert/strict'
import { authorIncomeProtectionCutoff, insertProtectedAuthorEarnings } from '../services/authorIncomeProtectionWriter.service.js'
const cutoff='2026-01-01T00:00:00.000Z'
const env={SHADOW_AUTHOR_INCOME_PROTECTION_READY:'true',SHADOW_AUTHOR_INCOME_PROTECTION_ENABLED_AT:cutoff}
const referralEnv={...env,SHADOW_REFERRAL_EPISODE_ACCOUNTING_READY:'true'}
const legacy={env}
const row={unlock_transaction_id:'a',author_earned_diamonds:2.5,diamond_to_usd_rate:0.01,withholding_enabled:true,withholding_percent:10}
test('default off, including referral-enabled runtime',()=>{assert.equal(authorIncomeProtectionCutoff({}),null);assert.equal(authorIncomeProtectionCutoff({...referralEnv,SHADOW_AUTHOR_INCOME_PROTECTION_READY:'false'}),null)})
test('valid explicit cutoff',()=>assert.equal(authorIncomeProtectionCutoff(env),cutoff))
test('invalid or missing cutoff rejected',()=>{for(const v of [undefined,'bad','2099-01-01T00:00:00Z','2026-02-30T00:00:00Z'])assert.throws(()=>authorIncomeProtectionCutoff({...env,SHADOW_AUTHOR_INCOME_PROTECTION_ENABLED_AT:v}),/INVALID_CUTOFF/)})
test('referral path is permitted with the installed compatibility RPC',()=>assert.equal(authorIncomeProtectionCutoff(referralEnv),cutoff))
test('seller path remains excluded',()=>assert.throws(()=>authorIncomeProtectionCutoff({...referralEnv,SHADOW_SELLER_EPISODE_ACCOUNTING_READY:'true'}),/SELLER_WRITER_NOT_VERIFIED/))
test('uses one legacy RPC and returns canonical rows',async()=>{let calls=0;const data=[{...row,author_share_percent:50}];assert.deepEqual(await insertProtectedAuthorEarnings({rpc:async(name,args)=>{calls++;assert.equal(name,'shadow_insert_protected_author_earnings_v1');assert.deepEqual(args,{p_rows:[row],p_enabled_at:cutoff});return {data}}},[row],cutoff,legacy),data);assert.equal(calls,1)})
test('referral selects one compatibility RPC with exact payout precision',async()=>{let calls=0;const data=[{...row,author_share_percent:50}];assert.deepEqual(await insertProtectedAuthorEarnings({rpc:async(name,args)=>{calls++;assert.equal(name,'shadow_insert_protected_referral_earnings_v1');assert.deepEqual(args,{p_rows:[{...row,author_gross_usd:'0.025000',withholding_amount_usd:'0.002500',author_net_payout_usd:'0.022500'}],p_enabled_at:cutoff});return {data}}},[row],cutoff,{env:referralEnv}),data);assert.equal(calls,1)})
test('duplicate keys rejected before RPC',async()=>{await assert.rejects(insertProtectedAuthorEarnings({},[row,row],cutoff,legacy),/INVALID_KEYS/)})
test('empty batch needs no RPC',async()=>assert.deepEqual(await insertProtectedAuthorEarnings({},[],cutoff,legacy),[]))
test('RPC failure does not fall back in either mode',async()=>{for(const e of [env,referralEnv]){let calls=0;await assert.rejects(insertProtectedAuthorEarnings({rpc:async()=>{calls++;return {error:new Error('network')}}},[row],cutoff,{env:e}),/network/);assert.equal(calls,1)}})
test('incomplete or wrong canonical response rejected',async()=>{for(const data of [null,[],[{unlock_transaction_id:'b'}]])await assert.rejects(insertProtectedAuthorEarnings({rpc:async()=>({data})},[row],cutoff,legacy),/INVALID_RESULT/)})
test('seller route cannot call the compatibility RPC',async()=>{await assert.rejects(insertProtectedAuthorEarnings({},[row],cutoff,{env:{...referralEnv,SHADOW_SELLER_EPISODE_ACCOUNTING_READY:'true'}}),/SELLER_WRITER_NOT_VERIFIED/)})
test('referral rejects invalid financial values before RPC',async()=>{await assert.rejects(insertProtectedAuthorEarnings({},[{...row,author_earned_diamonds:-1}],cutoff,{env:referralEnv}),/REFERRAL_INVALID_PAYOUT_NUMBER/)})
