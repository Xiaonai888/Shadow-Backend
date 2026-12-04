import test from 'node:test'
import assert from 'node:assert/strict'
import {createReceiptProviderCheck,receiptProviderProductionConfigured as config} from '../src/services/payment-receipt/receiptProviderCheck.service.js'
const S='aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa',O='bbbbbbbb-bbbb-4bbb-bbbb-bbbbbbbbbbbb'
const I='P1234567890123',created='2026-01-01T00:00:00Z',expires='2026-01-01T00:15:00Z'
const context={submissionId:S,status:'ready',orderId:O,orderPaymentStatus:'pending',intent:{order_id:O,merchant_transaction_id:I,expected_amount_usd:'12.30',currency:'USD',created_at:created,expires_at:expires}}
const settlement={confirmed:true,merchant_transaction_id:I,amount_usd:12.3,currency:'USD',provider_paid_at:'2026-01-01T00:05:00Z'}
function fixture({rows=[context,context],result=settlement,production=true,providerError=false}={}){
 let reads=0,calls=0
 const db={rpc(name,args){assert.equal(name,'shadow_receipt_provider_context_v1');assert.deepEqual(args,{p_submission_id:S});return {abortSignal:async()=>{const row=rows[reads++];return row?.error?{error:row.error}:{data:structuredClone(row)}}}}}
 const check=createReceiptProviderCheck({db,isProduction:()=>production,now:()=>Date.parse('2026-01-01T00:10:00Z'),verifySettlement:async(intent,{signal})=>{calls++;assert.equal(intent.merchant_transaction_id,I);assert.ok(signal instanceof AbortSignal);if(providerError)throw Error('private detail');return result}})
 return {check,counts:()=>[reads,calls]}
}
test('approved order proof, not receipt approval, no private identifiers',async()=>{const f=fixture();const r=await f.check(S);assert.deepEqual(f.counts(),[2,1]);assert.equal(r.providerApproved,true);assert.equal(r.paymentTimeWithinIntent,true);assert.equal(r.paymentApproved,false);assert.equal(r.canAutoApprove,false);assert.equal(r.receiptPaymentVerified,false);assert.equal(JSON.stringify(r).includes(I),false)})
for(const status of ['unbound','scope_mismatch','order_not_payable','missing_intent','intent_mismatch'])test(`blocked ${status} never calls provider`,async()=>{const f=fixture({rows:[{submissionId:S,status}]});const r=await f.check(S);assert.equal(r.status,status);assert.equal(r.providerApproved,false);assert.deepEqual(f.counts(),[1,0])})
test('sandbox blocked',async()=>{const f=fixture({production:false});assert.equal((await f.check(S)).status,'provider_not_configured');assert.deepEqual(f.counts(),[1,0])})
test('provider not approved',async()=>{const f=fixture({result:{confirmed:false}});assert.equal((await f.check(S)).status,'provider_not_approved');assert.deepEqual(f.counts(),[1,1])})
test('provider error redacted',async()=>{const f=fixture({providerError:true});await assert.rejects(f.check(S),{message:'RECEIPT_PROVIDER_CHECK_UNAVAILABLE'})})
for(const [name,patch] of [['wrong ID',{merchant_transaction_id:'P9999999999999'}],['wrong amount',{amount_usd:12.31}],['wrong currency',{currency:'KHR'}]])test(name,async()=>{const f=fixture({result:{...settlement,...patch}});await assert.rejects(f.check(S),{code:'RECEIPT_PROVIDER_RESPONSE_INVALID'})})
test('null provider response',async()=>{await assert.rejects(fixture({result:null}).check(S),{code:'RECEIPT_PROVIDER_RESPONSE_INVALID'})})
test('invalid submission id',async()=>{const f=fixture();await assert.rejects(f.check('bad'),{code:'RECEIPT_INVALID_ID'});assert.deepEqual(f.counts(),[0,0])})
test('missing receipt',async()=>{await assert.rejects(fixture({rows:[{error:{message:'RECEIPT_NOT_FOUND'}}]}).check(S),{statusCode:404})})
test('malformed intent',async()=>{const f=fixture({rows:[{...context,intent:{...context.intent,merchant_transaction_id:'bad'}}]});await assert.rejects(f.check(S),{code:'RECEIPT_PROVIDER_CONTEXT_INVALID'});assert.deepEqual(f.counts(),[1,0])})
test('order changes during check',async()=>{const f=fixture({rows:[context,{...context,orderPaymentStatus:'paid'}]});assert.equal((await f.check(S)).status,'order_changed')})
for(const [name,value] of [['missing time',null],['late time','2026-01-01T00:20:00Z'],['early time','2025-12-31T23:59:00Z']])test(name,async()=>{const r=await fixture({result:{...settlement,provider_paid_at:value}}).check(S);assert.equal(r.providerApproved,true);assert.equal(r.paymentTimeWithinIntent,false);assert.equal(r.paymentApproved,false)})
test('production host configuration',()=>{assert.equal(config('production',''),true);assert.equal(config('live','https://checkout.payway.com.kh/api/payment-gateway/v1/payments/check-transaction-2'),true);for(const [mode,url] of [['sandbox',''],['production','https://checkout-sandbox.payway.com.kh/api/payment-gateway/v1/payments/check-transaction-2'],['production','https://evil.example/'],['production','https://checkout.payway.com.kh/wrong'],['production','https://checkout.payway.com.kh/api/payment-gateway/v1/payments/check-transaction-2?secret=x']])assert.equal(config(mode,url),false)})
